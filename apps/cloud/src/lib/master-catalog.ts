import type { CodelessRow, LineCodes } from "./product-import";
import {
  catalogItemVisibleForStore,
  cleanBrand,
  cleanName,
  inferIndustryFromCategory,
  isCrowdCatalogBarcode,
  isRetailIndustry,
  primaryIndustryForStore,
  translateName,
  type RetailIndustry,
} from "@marketpro/shared";
import { isOfficialAtgGoodsCode, sureForName, sureForRussian, sureForShelf, suggestForName } from "./classifiers";
import {
  catalogTemplateCsv,
  parseCatalogCsv,
  parseCatalogUpload,
  type CatalogImportIssue,
  type CatalogImportRow,
} from "./catalog-import";
import { MASTER_CATALOG_SEED } from "./master-catalog-seed";
import { catalogSeed } from "./catalog-seed-state";
import { prismaEnabled } from "./db-mode";
import { recall } from "./barcode-journal";
import { lookupOnline, lookupShelf } from "./barcode-online";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { getPrismaClient } from "./prisma-client";
import { catalogStamp } from "./prisma-store";
import { armenian, cardNames, latinOnly } from "./card-name";
import { checkedCode, completed, vague } from "./catalog-check";
import { atgForBrand, brandInName, guessBrand, inArmenian, isFreeSource, lookupOpenCatalog, wholeInArmenian, type OpenProduct } from "./open-catalog";
import { mutateDb, readDb } from "./persistence";
import type { StoreIndustryProfile } from "@marketpro/shared";
import type { DatabaseShape, MasterCatalogItem, Product, PublicMasterCatalogItem, Store } from "./types";

export { MASTER_CATALOG_SEED, catalogTemplateCsv };

const PRIVATE_CATALOG_KEYS = [
  "price",
  "salePriceAmd",
  "costPriceAmd",
  "stock",
  "stockQty",
  "storeId",
  "storeName",
  "branchId",
  "organizationId",
] as const;

function catalogKey(item: { barcode?: string | null; nameHy: string; nameRu: string }): string {
  const barcode = item.barcode?.trim() ?? "";
  if (barcode) return `b:${barcode}`;
  return `n:${item.nameHy.trim().toLowerCase()}|${item.nameRu.trim().toLowerCase()}`;
}

function resolveIndustry(input: { industry?: string | null; category?: string | null; categoryHy?: string | null }): RetailIndustry {
  if (isRetailIndustry(input.industry)) return input.industry;
  return inferIndustryFromCategory(input.categoryHy || input.category);
}

function fillCatalogItem(
  input: Partial<MasterCatalogItem> & { nameHy: string; nameRu: string; unit: string; atgCode: string }
): Omit<MasterCatalogItem, "id" | "updatedAt"> {
  const categoryHy = (input.categoryHy || input.category || "Նպարեղեն").trim();
  const categoryRu = (input.categoryRu || input.category || categoryHy).trim();
  return {
    barcode: (input.barcode ?? "").trim(),
    nameHy: input.nameHy.trim(),
    nameRu: (input.nameRu || input.nameHy).trim(),
    unit: (input.unit || "հատ").trim(),
    atgCode: input.atgCode.trim(),
    category: categoryHy,
    categoryHy,
    categoryRu,
    industry: resolveIndustry({ industry: input.industry, category: input.category, categoryHy }),
    defaultQuickTile: Boolean(input.defaultQuickTile),
    brand: (input.brand ?? "").trim(),
  };
}

export function toPublicCatalogItem(item: MasterCatalogItem): PublicMasterCatalogItem {
  return {
    id: item.id,
    barcode: item.barcode ?? "",
    nameHy: item.nameHy,
    nameRu: item.nameRu,
    unit: item.unit,
    atgCode: item.atgCode,
    category: item.category,
    categoryHy: item.categoryHy,
    categoryRu: item.categoryRu,
    industry: item.industry || "grocery",
    defaultQuickTile: Boolean(item.defaultQuickTile),
    brand: item.brand ?? "",
    source: "shops",
  };
}

/** По марке код ставим, только если само название не говорит о другом: «Карниз Dance» не косметика Dance Legend. */
function codeOfBrand(name: string, brand: string): string {
  const code = atgForBrand(brand);
  const hints = code ? suggestForName(name, name, 40) : [];
  return hints.length === 0 || hints.some((hit) => hit.code === code) ? code : "";
}

/** Товар из открытой базы в том же виде, что и из общей: экрану всё равно, откуда он пришёл. */
export function openToPublicItem(item: OpenProduct): PublicMasterCatalogItem {
  const name = cleanName(item.name) || item.name;
  const brand = cleanBrand(item.brand) || brandInName(name, item.barcode) || guessBrand(name);
  const translated = item.nameHy ? null : translateName(name, brand);
  const own = translated ?? { nameHy: item.nameHy || inArmenian(name, brand), nameRu: name };
  // код выбираем по названию источника: армянский перевод ради кода не проверяли
  const named = item.nameHy ? sureForShelf(item.nameHy, name, item.section) : sureForRussian(name, item.category) || (translated ? sureForName(own.nameHy, own.nameRu) : "");
  const atgCode = item.atgCode || named || codeOfBrand(name, brand);
  const names = item.nameHy || translated ? own : cardNames(name, brand, atgCode, item.category);
  return {
    id: `open:${item.barcode}`,
    barcode: item.barcode,
    ...names,
    unit: "հատ",
    atgCode,
    category: item.category,
    categoryHy: item.category,
    categoryRu: item.category,
    industry: inferIndustryFromCategory(item.category),
    defaultQuickTile: false,
    brand,
    source: item.source,
  };
}

/** Армянское название источника или перевод, в котором понято каждое слово: лучшего у магазинов Армении можно не искать. */
const saidInArmenian = (item: OpenProduct): boolean => {
  const name = cleanName(item.name) || item.name;
  const brand = cleanBrand(item.brand);
  return Boolean(item.nameHy || translateName(name, brand) || wholeInArmenian(name, brand));
};

/** Что об этом коде знают открытая база и внешние каталоги. Хорошего армянского названия нет: спрашиваем магазины Армении. */
async function lookupOutside(barcode: string): Promise<OpenProduct | null> {
  const open = lookupOpenCatalog(barcode);
  if (open && saidInArmenian(open)) return open;
  const online = await (open && !latinOnly(open.name) ? lookupShelf(barcode) : lookupOnline(barcode));
  if (!open) return online;
  const clearer = online && (online.nameHy || !latinOnly(online.name));
  return clearer ? { ...open, name: online.name, nameHy: online.nameHy, section: online.section, brand: open.brand || online.brand, source: online.source } : open;
}

/** Запись магазина ничего не говорит следующему: «Ծխախոտ» без марки или русское название в армянском поле. */
const thin = (item: Pick<MasterCatalogItem, "nameHy" | "nameRu" | "brand">) => !armenian(item.nameHy) || vague(item.nameHy) || !item.brand?.trim();

/** Что известно о штрихкоде: запись магазинов, дополненная открытой базой и каталогами, а без неё они сами. */
export async function lookupBarcode(barcode: string): Promise<PublicMasterCatalogItem | null> {
  const known = await lookupMasterCatalog(barcode);
  if (!known) {
    const outside = await lookupOutside(barcode);
    return outside && openToPublicItem(outside);
  }
  const item = toPublicCatalogItem(known);
  return completed(item, barcode, thin(item) ? await lookupOutside(barcode) : lookupOpenCatalog(barcode));
}

export function catalogResponseHasPrivateFields(payload: unknown): boolean {
  const text = JSON.stringify(payload);
  return PRIVATE_CATALOG_KEYS.some((key) => text.includes(`"${key}"`));
}

/** Выдуманные штрихкоды старого шаблонного каталога: 4850003 + 5 цифр порядкового номера + контрольная цифра. */
const LEGACY_SEED_BARCODE = /^4850003\d{6}$/;

function seedNameKey(item: { nameHy: string; nameRu: string; atgCode: string }): string {
  return `${item.nameHy}|${item.nameRu}|${item.atgCode}`;
}

const SEED_NAME_KEYS = new Set(MASTER_CATALOG_SEED.map((row) => seedNameKey(row)));

function isLegacySeedRow(item: { barcode?: string | null; nameHy: string; nameRu: string; atgCode: string }): boolean {
  return LEGACY_SEED_BARCODE.test(item.barcode?.trim() ?? "") && SEED_NAME_KEYS.has(seedNameKey(item));
}

/** Меняется при любом добавлении, правке или удалении в общей базе. */
export async function masterCatalogVersion(): Promise<string> {
  if (prismaEnabled()) return catalogStamp();
  const { masterCatalog } = await readDb({ catalog: "all" });
  let latest = "";
  for (const item of masterCatalog) if (item.updatedAt > latest) latest = item.updatedAt;
  return `${masterCatalog.length}:${latest}`;
}

export async function ensureMasterCatalogSeeded(): Promise<void> {
  if (catalogSeed.done && prismaEnabled()) return;
  await seedMasterCatalog();
  catalogSeed.done = true;
}

async function seedMasterCatalog(): Promise<void> {
  const db = await readDb({ catalog: "all" });
  const hasLegacy = db.masterCatalog.some(isLegacySeedRow);
  if (hasLegacy) {
    // убираем у шаблонных товаров выдуманные штрихкоды; сами товары остаются (название и код ԱՏԳ ԱԱ)
    await mutateDb({ catalog: "all" }, (store) => {
      const seen = new Set(store.masterCatalog.filter((item) => !isLegacySeedRow(item)).map((item) => catalogKey(item)));
      const kept: typeof store.masterCatalog = [];
      for (const item of store.masterCatalog) {
        if (isLegacySeedRow(item)) {
          const cleaned = { ...item, barcode: "", updatedAt: nowIso() };
          const key = catalogKey(cleaned);
          if (seen.has(key)) continue;
          seen.add(key);
          kept.push(cleaned);
        } else {
          kept.push(item);
        }
      }
      store.masterCatalog = kept;
    });
  }
  if (db.masterCatalog.length > 0) return;
  await mutateDb({ catalog: "all" }, (store) => {
    if (store.masterCatalog.length > 0) return;
    const stamp = nowIso();
    for (const row of MASTER_CATALOG_SEED) {
      if (isOfficialAtgGoodsCode(row.atgCode)) store.masterCatalog.push({ ...row, id: newId(), updatedAt: stamp });
    }
  });
}

export async function lookupMasterCatalog(barcode: string): Promise<MasterCatalogItem | null> {
  await ensureMasterCatalogSeeded();
  const needle = barcode.trim();
  if (!needle) return null;
  const db = await readDb({ catalog: { barcodes: [needle] } });
  return db.masterCatalog.find((item) => item.barcode === needle) ?? null;
}

const byArmenianName = new Intl.Collator("hy");

export async function searchMasterCatalog(
  query?: string,
  limit = 40,
  options?: { store?: StoreIndustryProfile | Store | null; searchAll?: boolean; industry?: string }
): Promise<MasterCatalogItem[]> {
  await ensureMasterCatalogSeeded();
  const db = await readDb({ catalog: "all" });
  const q = query?.trim().toLowerCase() ?? "";
  const industryFilter = options?.industry && options.industry !== "all" ? options.industry : "";
  return db.masterCatalog
    .filter((item) => {
      if (industryFilter && item.industry !== industryFilter) return false;
      if (options?.store && !catalogItemVisibleForStore(item.industry, options.store, Boolean(options.searchAll))) {
        return false;
      }
      if (!q) return true;
      return `${item.barcode} ${item.nameHy} ${item.nameRu} ${item.atgCode} ${item.category} ${item.categoryHy} ${item.categoryRu} ${item.industry}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => byArmenianName.compare(a.nameHy, b.nameHy))
    .slice(0, q ? limit : Math.max(limit, db.masterCatalog.length));
}

export async function listMasterCatalog(query?: string, industry?: string): Promise<MasterCatalogItem[]> {
  return searchMasterCatalog(query, Number.MAX_SAFE_INTEGER, { industry });
}

export async function upsertMasterCatalogItem(
  input: Partial<MasterCatalogItem> & { barcode?: string; nameHy: string; nameRu: string; unit: string; atgCode: string; category?: string }
): Promise<MasterCatalogItem> {
  if (!isOfficialAtgGoodsCode(input.atgCode)) {
    throw new DomainError("invalid_classifier");
  }
  const filled = fillCatalogItem(input);
  return mutateDb({ catalog: "all" }, (db) => {
    const existing = input.id
      ? db.masterCatalog.find((item) => item.id === input.id)
      : filled.barcode
        ? db.masterCatalog.find((item) => item.barcode === filled.barcode)
        : db.masterCatalog.find((item) => !item.barcode && item.nameHy === filled.nameHy && item.nameRu === filled.nameRu);
    if (filled.barcode && db.masterCatalog.some((item) => item.barcode === filled.barcode && item.id !== existing?.id)) {
      throw new DomainError("barcode_taken", 409);
    }
    if (existing) {
      Object.assign(existing, filled, { updatedAt: nowIso() });
      return existing;
    }
    const item: MasterCatalogItem = {
      id: newId(),
      ...filled,
      updatedAt: nowIso(),
    };
    db.masterCatalog.push(item);
    return item;
  });
}

export async function deleteMasterCatalogItem(id: string): Promise<void> {
  await mutateDb({ catalog: "all" }, (db) => {
    db.masterCatalog = db.masterCatalog.filter((item) => item.id !== id);
  });
}

export interface CatalogImportResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: CatalogImportIssue[];
}

async function upsertCatalogRows(rows: CatalogImportRow[]): Promise<CatalogImportResult> {
  return mutateDb({ catalog: "all" }, (db) => {
    const stamp = nowIso();
    const known = new Map(db.masterCatalog.map((item) => [catalogKey(item), item]));
    let imported = 0;
    let updated = 0;
    for (const row of rows) {
      const filled = fillCatalogItem(row);
      const key = catalogKey(filled);
      const existing = known.get(key);
      if (existing) {
        const same = Object.entries(filled).every(([field, value]) => existing[field as keyof MasterCatalogItem] === value);
        // повторная загрузка того же файла ничего не переписывает и не заставляет кассы качать базу заново
        if (!same) Object.assign(existing, filled, { updatedAt: stamp });
        updated += 1;
        continue;
      }
      const item = { id: newId(), ...filled, updatedAt: stamp };
      db.masterCatalog.push(item);
      known.set(key, item);
      imported += 1;
    }
    return { imported, updated, skipped: 0, errors: [] };
  });
}

export async function importMasterCatalogRows(rows: CatalogImportRow[], errors: CatalogImportIssue[] = []): Promise<CatalogImportResult> {
  await ensureMasterCatalogSeeded();
  if (rows.length === 0) return { imported: 0, updated: 0, skipped: errors.length, errors };
  const result = await upsertCatalogRows(rows);
  return { ...result, skipped: errors.length, errors };
}

export async function importMasterCatalogCsv(text: string): Promise<CatalogImportResult> {
  const parsed = parseCatalogCsv(text);
  return importMasterCatalogRows(parsed.rows, parsed.errors);
}

/** Строки без кода ԱՏԳ не теряются: они возвращаются с подсказками, и файл отправляется ещё раз с выбранными кодами. */
export async function importMasterCatalogFile(filename: string, buffer: Buffer, codes: LineCodes = {}): Promise<CatalogImportResult & { needCode: CodelessRow[] }> {
  const parsed = parseCatalogUpload(filename, buffer, codes);
  return { ...(await importMasterCatalogRows(parsed.rows, parsed.errors)), needCode: parsed.needCode };
}

function contributeIntoDb(
  db: DatabaseShape,
  store: Store | undefined,
  product: Pick<Product, "nameHy" | "nameRu" | "adgCode" | "unit" | "barcodes"> & { brand?: string; industry?: string; category?: string }
): number {
  if (!isOfficialAtgGoodsCode(product.adgCode)) return 0;
  let added = 0;
  const stamp = nowIso();
  const industry = isRetailIndustry(product.industry)
    ? product.industry
    : primaryIndustryForStore(store);
  for (const raw of product.barcodes ?? []) {
    const barcode = String(raw ?? "").trim();
    if (!isCrowdCatalogBarcode(barcode)) continue;
    const open = lookupOpenCatalog(barcode);
    const atgCode = checkedCode(product.adgCode, product.nameHy, product.nameRu, open?.atgCode);
    const existing = db.masterCatalog.find((item) => item.barcode === barcode);
    if (existing) {
      // первый магазин мог не знать фирму или ошибиться с кодом: следующий дополняет, но верное не меняет
      const brand = existing.brand?.trim() || product.brand?.trim() || "";
      const wrong = checkedCode(existing.atgCode, existing.nameHy, existing.nameRu, open?.atgCode) !== existing.atgCode;
      if (brand !== (existing.brand ?? "") || (wrong && atgCode !== existing.atgCode)) Object.assign(existing, { brand, atgCode: wrong ? atgCode : existing.atgCode, updatedAt: stamp });
      continue;
    }
    // дословное название из источника со своей лицензией в общую базу не переписываем: товар в открытой базе уже есть
    const borrowed = [open, recall(barcode)].some((outside) => {
      if (!outside || isFreeSource(outside.source)) return false;
      const { nameHy, nameRu } = openToPublicItem(outside);
      return [nameHy, nameRu].includes(product.nameHy.trim());
    });
    if (borrowed) continue;
    db.masterCatalog.push({
      id: newId(),
      barcode,
      nameHy: product.nameHy.trim(),
      nameRu: (product.nameRu || product.nameHy).trim(),
      unit: product.unit || "հատ",
      atgCode,
      category: product.category?.trim() || industry,
      categoryHy: product.category?.trim() || industry,
      categoryRu: product.category?.trim() || industry,
      industry,
      defaultQuickTile: false,
      brand: product.brand?.trim() ?? "",
      updatedAt: stamp,
    });
    added += 1;
  }
  return added;
}

export function contributeAnonymousCatalogInDb(
  db: DatabaseShape,
  storeId: string,
  product: Pick<Product, "nameHy" | "nameRu" | "adgCode" | "unit" | "barcodes"> & { brand?: string; industry?: string; category?: string }
): number {
  return contributeIntoDb(db, db.stores.find((s) => s.id === storeId), product);
}
