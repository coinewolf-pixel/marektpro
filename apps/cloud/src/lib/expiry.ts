import { batchesLeft, roundMoney, roundQty } from "@marketpro/shared";
import { applyStockBatch, getStoreBranch } from "./domain";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { addDays, dayOf, isDay } from "./period";
import { mutateDb, readDb } from "./persistence";
import type { DatabaseShape, ProductBatch } from "./types";

/** Раньше этого срока товар не принимают: ошибка в годе. */
const PAST_DAYS = 365;
const FUTURE_DAYS = 3650;
const MAX_QTY = 1_000_000;

const sane = (day: unknown): day is string => {
  const today = dayOf(Date.now());
  return isDay(day) && day >= addDays(today, -PAST_DAYS) && day <= addDays(today, FUTURE_DAYS);
};

/** Партия из прихода. Дату, в которой ошиблись годом, пропускаем: сам приход из-за неё не теряется. */
export function pushBatch(db: DatabaseShape, batch: Pick<ProductBatch, "storeId" | "branchId" | "productId" | "qty" | "deliveryId"> & { id?: string; expiresOn: unknown }): void {
  if (!sane(batch.expiresOn) || !(batch.qty > 0)) return;
  db.productBatches.push({ ...batch, id: batch.id ?? newId(), expiresOn: batch.expiresOn, qty: roundQty(batch.qty), closedAt: null, createdAt: nowIso() });
}

export interface ExpiringRow {
  id: string;
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  barcode: string;
  adgCode: string;
  branchId: string;
  branch: string;
  expiresOn: string;
  /** Меньше нуля: срок прошёл. */
  daysLeft: number;
  /** Сколько ещё на полке, по расчёту. */
  leftQty: number;
  costAmd: number | null;
}

/** Что скоро испортится. Проданное раньше партий с более поздним сроком уже вычтено. */
export async function listExpiring(storeId: string, days: number, branchId?: string | null): Promise<ExpiringRow[]> {
  const seen = await readDb({ store: storeId, batches: true });
  const branch = branchId && branchId !== "all" ? seen.branches.find((b) => b.id === branchId || b.publicId === branchId)?.id ?? "-" : null;
  const batches = seen.productBatches.filter((b) => !branch || b.branchId === branch);
  const db = await readDb({ store: storeId, products: { ids: [...new Set(batches.map((b) => b.productId))] } });
  const goods = new Map(db.products.filter((p) => p.isActive).map((p) => [p.id, p]));
  const stock = new Map(db.branchStock.map((row) => [`${row.branchId}:${row.productId}`, row.stockQty]));
  const today = dayOf(Date.now());
  const last = addDays(today, days);
  const places = new Map<string, ProductBatch[]>();
  for (const batch of batches) {
    const key = `${batch.branchId}:${batch.productId}`;
    places.set(key, [...(places.get(key) ?? []), batch]);
  }
  return [...places]
    .flatMap(([key, list]) => batchesLeft(list, stock.get(key) ?? 0))
    .flatMap((batch): ExpiringRow[] => {
      const product = goods.get(batch.productId);
      if (!product || batch.leftQty <= 0 || batch.expiresOn > last) return [];
      return [{
        id: batch.id, productId: product.id, nameHy: product.nameHy, nameRu: product.nameRu, unit: product.unit, barcode: product.barcodes[0] ?? "", adgCode: product.adgCode, branchId: batch.branchId,
        branch: seen.branches.length > 1 ? (seen.branches.find((b) => b.id === batch.branchId)?.name ?? "") : "", expiresOn: batch.expiresOn,
        daysLeft: Math.round((Date.parse(batch.expiresOn) - Date.parse(today)) / 86_400_000), leftQty: batch.leftQty,
        costAmd: product.costPriceAmd === null ? null : roundMoney(batch.leftQty * product.costPriceAmd),
      }];
    })
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.nameHy.localeCompare(b.nameHy));
}

/** Срок товара, который уже лежит на полке. */
export async function addBatch(storeId: string, input: { productId?: string; expiresOn?: string; qty?: number; branchId?: string | null }): Promise<void> {
  const qty = Number(input.qty);
  if (!sane(input.expiresOn)) throw new DomainError("invalid_day", 400, "Ստուգեք ժամկետը", "Проверьте срок годности");
  if (!(qty > 0) || qty > MAX_QTY) throw new DomainError("invalid_qty", 400, "Ստուգեք քանակը", "Проверьте количество");
  const branchId = await getStoreBranch(storeId, input.branchId);
  await mutateDb({ store: storeId, products: { ids: [String(input.productId ?? "")] }, batches: {} }, (db) => {
    const product = db.products.find((p) => p.id === input.productId && p.isActive);
    if (!product) throw new DomainError("not_found", 404);
    pushBatch(db, { storeId, branchId, productId: product.id, qty, deliveryId: null, expiresOn: input.expiresOn });
  });
}

/** Сотрудник, закреплённый за точкой, чужую точку не трогает. */
const mayTouch = (batch: ProductBatch, branchId: string | null) => !branchId || branchId === "all" || batch.branchId === branchId;

/** Партии больше нет: продали, раздали или записали по ошибке. */
export async function closeBatch(storeId: string, id: string, branchId: string | null): Promise<void> {
  await mutateDb({ store: storeId, batches: true }, (db) => {
    const batch = db.productBatches.find((b) => b.id === id && mayTouch(b, branchId));
    if (!batch) throw new DomainError("not_found", 404);
    batch.closedAt = nowIso();
  });
}

/** Просроченное списывается со склада, партия закрывается одной операцией. */
export async function writeOffBatch(storeId: string, input: { id: string; qty: number; note: string; author: string; branchId: string | null }): Promise<void> {
  const db = await readDb({ store: storeId, batches: true });
  const batch = db.productBatches.find((b) => b.id === input.id && mayTouch(b, input.branchId));
  if (!batch) throw new DomainError("not_found", 404);
  await applyStockBatch(
    storeId,
    // ключ партии: второе нажатие не спишет товар второй раз
    { batchId: `exp-${batch.id.replace(/[^\w-]/g, "-").slice(-50)}`, type: "writeoff", lines: [{ productId: batch.productId, qty: input.qty }], note: input.note.slice(0, 200), branchId: batch.branchId, author: input.author },
    (now) => {
      const row = now.productBatches.find((b) => b.id === batch.id);
      if (row) row.closedAt = nowIso();
    }
  );
}
