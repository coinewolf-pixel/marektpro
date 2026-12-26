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
import type { MasterCatalogItem } from "./types";

export { MASTER_CATALOG_SEED, catalogTemplateCsv };

function catalogKey(item: { barcode?: string | null; nameHy: string; nameRu: string }): string {
  const barcode = item.barcode?.trim() ?? "";
  if (barcode) return `b:${barcode}`;
  return `n:${item.nameHy.trim().toLowerCase()}|${item.nameRu.trim().toLowerCase()}`;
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
    defaultQuickTile: Boolean(input.defaultQuickTile),
  };
}

export async function ensureMasterCatalogSeeded(): Promise<void> {
  const db = await readDb();
  const existing = new Set(db.masterCatalog.map((item) => catalogKey(item)));
  const missing = MASTER_CATALOG_SEED.filter((row) => isOfficialAtgGoodsCode(row.atgCode) && !existing.has(catalogKey(row)));
  if (missing.length === 0 && db.masterCatalog.length >= MASTER_CATALOG_SEED.length) return;
  await mutateDb((store) => {
    const stamp = nowIso();
    const keys = new Set(store.masterCatalog.map((item) => catalogKey(item)));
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

export async function searchMasterCatalog(query?: string, limit = 40): Promise<MasterCatalogItem[]> {
  await ensureMasterCatalogSeeded();
  const db = await readDb();
  const q = query?.trim().toLowerCase() ?? "";
  return db.masterCatalog
    .filter((item) => {
      if (!q) return true;
      return `${item.barcode} ${item.nameHy} ${item.nameRu} ${item.atgCode} ${item.category} ${item.categoryHy} ${item.categoryRu}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => a.nameHy.localeCompare(b.nameHy, "hy"))
    .slice(0, q ? limit : Math.max(limit, db.masterCatalog.length));
}

export async function listMasterCatalog(query?: string): Promise<MasterCatalogItem[]> {
  return searchMasterCatalog(query, 5000);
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
