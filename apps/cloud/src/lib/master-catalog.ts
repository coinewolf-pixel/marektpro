import {
  catalogItemVisibleForStore,
  inferIndustryFromCategory,
  isCrowdCatalogBarcode,
  isRetailIndustry,
  primaryIndustryForStore,
  type RetailIndustry,
} from "@marketpro/shared";
import { isOfficialAtgGoodsCode } from "./classifiers";
import {
  catalogTemplateCsv,
  parseCatalogCsv,
  parseCatalogUpload,
  type CatalogImportIssue,
  type CatalogImportRow,
} from "./catalog-import";
import { MASTER_CATALOG_SEED } from "./master-catalog-seed";
import { newId, nowIso } from "./ids";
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
  };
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

export async function ensureMasterCatalogSeeded(): Promise<void> {
  const db = await readDb();
  const hasLegacy = db.masterCatalog.some(isLegacySeedRow);
  if (hasLegacy) {
    // убираем у шаблонных товаров выдуманные штрихкоды; сами товары остаются (название и код ԱՏԳ ԱԱ)
    await mutateDb((store) => {
      const seen = new Set(store.masterCatalog.filter((item) => !isLegacySeedRow(item)).map((item) => catalogKey(item)));
      const kept: typeof store.masterCatalog = [];
      for (const item of store.masterCatalog) {
        if (isLegacySeedRow(item)) {
          const cleaned = { ...item, barcode: "" };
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
  const refreshed = hasLegacy ? await readDb() : db;
  const existing = new Set(refreshed.masterCatalog.map((item) => catalogKey(item)));
  const missing = MASTER_CATALOG_SEED.filter((row) => isOfficialAtgGoodsCode(row.atgCode) && !existing.has(catalogKey(row)));
  const needsIndustry = db.masterCatalog.some((item) => !item.industry);
  if (missing.length === 0 && !needsIndustry && db.masterCatalog.length >= MASTER_CATALOG_SEED.length) return;
  await mutateDb((store) => {
    const stamp = nowIso();
    const keys = new Set(store.masterCatalog.map((item) => catalogKey(item)));
    for (const item of store.masterCatalog) {
      if (!item.industry) item.industry = resolveIndustry(item);
    }
    for (const row of MASTER_CATALOG_SEED) {
      if (!isOfficialAtgGoodsCode(row.atgCode)) continue;
      const key = catalogKey(row);
      if (keys.has(key)) continue;
      store.masterCatalog.push({ ...row, id: newId(), updatedAt: stamp });
      keys.add(key);
    }
  });
}

export async function lookupMasterCatalog(barcode: string): Promise<MasterCatalogItem | null> {
  await ensureMasterCatalogSeeded();
  const needle = barcode.trim();
  if (!needle) return null;
  const db = await readDb();
  return db.masterCatalog.find((item) => item.barcode === needle) ?? null;
}

export async function searchMasterCatalog(
  query?: string,
  limit = 40,
  options?: { store?: StoreIndustryProfile | Store | null; searchAll?: boolean; industry?: string }
): Promise<MasterCatalogItem[]> {
  await ensureMasterCatalogSeeded();
  const db = await readDb();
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
    .sort((a, b) => a.nameHy.localeCompare(b.nameHy, "hy"))
    .slice(0, q ? limit : Math.max(limit, db.masterCatalog.length));
}

export async function listMasterCatalog(query?: string, industry?: string): Promise<MasterCatalogItem[]> {
  return searchMasterCatalog(query, 5000, { industry });
}

export async function upsertMasterCatalogItem(
  input: Partial<MasterCatalogItem> & { barcode?: string; nameHy: string; nameRu: string; unit: string; atgCode: string; category?: string }
): Promise<MasterCatalogItem> {
  if (!isOfficialAtgGoodsCode(input.atgCode)) {
    throw new Error("invalid_classifier");
  }
  const filled = fillCatalogItem(input);
  return mutateDb((db) => {
    const existing = input.id
      ? db.masterCatalog.find((item) => item.id === input.id)
      : filled.barcode
        ? db.masterCatalog.find((item) => item.barcode === filled.barcode)
        : db.masterCatalog.find((item) => !item.barcode && item.nameHy === filled.nameHy && item.nameRu === filled.nameRu);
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
  await mutateDb((db) => {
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
  let imported = 0;
  let updated = 0;
  await mutateDb((db) => {
    const stamp = nowIso();
    for (const row of rows) {
      const filled = fillCatalogItem(row);
      const existing = filled.barcode
        ? db.masterCatalog.find((item) => item.barcode === filled.barcode)
        : db.masterCatalog.find((item) => !item.barcode && item.nameHy === filled.nameHy && item.nameRu === filled.nameRu);
      if (existing) {
        Object.assign(existing, filled, { updatedAt: stamp });
        updated += 1;
      } else {
        db.masterCatalog.push({ id: newId(), ...filled, updatedAt: stamp });
        imported += 1;
      }
    }
  });
  return { imported, updated, skipped: 0, errors: [] };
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

export async function importMasterCatalogFile(filename: string, buffer: Buffer): Promise<CatalogImportResult> {
  const parsed = parseCatalogUpload(filename, buffer);
  return importMasterCatalogRows(parsed.rows, parsed.errors);
}

function contributeIntoDb(
  db: DatabaseShape,
  store: Store | undefined,
  product: Pick<Product, "nameHy" | "nameRu" | "adgCode" | "unit" | "barcodes"> & { industry?: string; category?: string }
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
    if (db.masterCatalog.some((item) => item.barcode === barcode)) continue;
    db.masterCatalog.push({
      id: newId(),
      barcode,
      nameHy: product.nameHy.trim(),
      nameRu: (product.nameRu || product.nameHy).trim(),
      unit: product.unit || "հատ",
      atgCode: product.adgCode,
      category: product.category?.trim() || industry,
      categoryHy: product.category?.trim() || industry,
      categoryRu: product.category?.trim() || industry,
      industry,
      defaultQuickTile: false,
      updatedAt: stamp,
    });
    added += 1;
  }
  return added;
}

export async function contributeAnonymousCatalogFromProduct(
  storeId: string,
  product: Pick<Product, "nameHy" | "nameRu" | "adgCode" | "unit" | "barcodes"> & { industry?: string; category?: string }
): Promise<number> {
  await ensureMasterCatalogSeeded();
  return mutateDb((db) => contributeIntoDb(db, db.stores.find((s) => s.id === storeId), product));
}

export function contributeAnonymousCatalogInDb(
  db: DatabaseShape,
  storeId: string,
  product: Pick<Product, "nameHy" | "nameRu" | "adgCode" | "unit" | "barcodes"> & { industry?: string; category?: string }
): number {
  return contributeIntoDb(db, db.stores.find((s) => s.id === storeId), product);
}
