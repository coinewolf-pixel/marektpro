import { Prisma } from "@prisma/client";
import { ORDER_PACE_DAYS, orderQty, roundMoney, roundQty, salesPerDay, supplierKey } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { listProducts } from "./domain";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import { salesPace, type Pace } from "./till-stock";

const DAY = 86_400_000;

export interface OrderRow {
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  barcode: string;
  stockQty: number;
  /** Сколько уходит в день; 0: продаж мало, заказ по минимуму из карточки. */
  perDay: number;
  qty: number;
  costPriceAmd: number | null;
  sumAmd: number | null;
}

export interface OrderGroup {
  /** Пусто: товар ещё не принимали с названием поставщика. */
  supplier: string;
  phone: string;
  rows: OrderRow[];
}

/** У кого каждый товар брали в последний раз. */
async function lastSuppliers(storeId: string): Promise<Map<string, string>> {
  if (prismaEnabled()) {
    const rows = await getPrismaClient().$queryRaw<Array<{ productId: string; supplier: string }>>`
      SELECT DISTINCT ON (m."productId") m."productId", d."supplier"
      FROM "StockMove" m JOIN "Delivery" d ON d."id" = regexp_replace(m."id", ':[0-9]+$', '')
      WHERE m."storeId" = ${storeId} AND m."type"::text = 'receive' AND d."storeId" = ${storeId} AND d."kind" = 'receive' AND d."canceledAt" IS NULL AND d."supplier" <> ''
      ORDER BY m."productId", m."createdAt" DESC`;
    return new Map(rows.map((row) => [row.productId, row.supplier]));
  }
  const db = await readDb({ store: storeId, moves: { all: true }, deliveries: { latest: { limit: 1_000_000, kind: "receive" } } });
  const docs = new Map(db.deliveries.filter((d) => !d.canceledAt && d.supplier).map((d) => [d.id, d.supplier]));
  const found = new Map<string, string>();
  for (const move of db.stockMoves.filter((m) => m.type === "receive").sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const supplier = docs.get(move.id.replace(/:\d+$/, ""));
    if (supplier) found.set(move.productId, supplier);
  }
  return found;
}

/** Сколько каждого продукта ушло на своё производство. Отменённое не считаем. */
async function usedPace(storeId: string, branchId: string | null, since: Date): Promise<Pace[]> {
  if (prismaEnabled()) {
    return getPrismaClient().$queryRaw<Pace[]>`
      SELECT m."productId", SUM(m."qty")::float8 AS "qty", MIN(m."createdAt") AS "first"
      FROM "StockMove" m JOIN "Delivery" d ON d."id" = regexp_replace(m."id", ':[0-9]+$', '')
      WHERE m."storeId" = ${storeId} AND m."type"::text = 'produce_out' AND m."createdAt" >= ${since} AND d."kind" = 'production' AND d."canceledAt" IS NULL
        ${branchId ? Prisma.sql`AND m."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY m."productId"`;
  }
  const db = await readDb({ store: storeId, moves: { all: true }, deliveries: { latest: { limit: 1_000_000, kind: "production" } } });
  const live = new Set(db.deliveries.filter((d) => !d.canceledAt).map((d) => d.id));
  const found = new Map<string, Pace>();
  for (const m of db.stockMoves) {
    const at = new Date(m.createdAt);
    if (m.type !== "produce_out" || at < since || (branchId && m.branchId !== branchId) || !live.has(m.id.replace(/:\d+$/, ""))) continue;
    const row = found.get(m.productId) ?? { productId: m.productId, qty: 0, first: at };
    found.set(m.productId, { ...row, qty: row.qty + m.qty, first: at < row.first ? at : row.first });
  }
  return [...found.values()];
}

/** Что заказать, чтобы товара хватило на `days` дней, по поставщикам. */
export async function orderList(storeId: string, days: number, branchId: string | null, now = Date.now()): Promise<OrderGroup[]> {
  const since = new Date(now - ORDER_PACE_DAYS * DAY);
  const db = await readDb({ store: storeId, suppliers: true, recipes: true });
  const branch = branchId && branchId !== "all" ? (db.branches.find((b) => b.id === branchId || b.publicId === branchId)?.id ?? "-") : null;
  const [products, pace, suppliers] = await Promise.all([
    listProducts(storeId, branch ?? "all"),
    salesPace(storeId, branch, since),
    lastSuppliers(storeId),
  ]);
  // мука и дрожжи не продаются, а уходят на хлеб: это тот же расход
  const own = new Set(db.recipes.filter((r) => !r.deletedAt).map((r) => r.productId));
  const sold = new Map(pace.map((row) => [row.productId, row]));
  for (const row of own.size > 0 ? await usedPace(storeId, branch, since) : []) {
    const same = sold.get(row.productId);
    sold.set(row.productId, same ? { ...row, qty: same.qty + row.qty, first: same.first < row.first ? same.first : row.first } : row);
  }
  const cards = new Map(db.suppliers.map((s) => [s.key, s]));
  const groups = new Map<string, OrderGroup>();
  for (const product of products) {
    // своё не заказывают, а делают
    if (own.has(product.id)) continue;
    const row = sold.get(product.id);
    const perDay = row ? salesPerDay(row.qty, (now - row.first.getTime()) / DAY) : 0;
    const qty = orderQty({ stockQty: product.stockQty, minStockQty: product.minStockQty, perDay, days, unit: product.unit });
    if (qty <= 0) continue;
    const supplier = suppliers.get(product.id) ?? "";
    const key = supplierKey(supplier);
    const group = groups.get(key) ?? { supplier, phone: cards.get(key)?.phone ?? "", rows: [] };
    group.rows.push({
      productId: product.id, nameHy: product.nameHy, nameRu: product.nameRu, unit: product.unit, barcode: product.barcodes[0] ?? "", stockQty: roundQty(product.stockQty), perDay: roundQty(perDay), qty,
      costPriceAmd: product.costPriceAmd, sumAmd: product.costPriceAmd === null ? null : roundMoney(qty * product.costPriceAmd),
    });
    groups.set(key, group);
  }
  for (const group of groups.values()) group.rows.sort((a, b) => a.nameHy.localeCompare(b.nameHy));
  // товары без поставщика в конце
  return [...groups.values()].sort((a, b) => Number(!a.supplier) - Number(!b.supplier) || b.rows.length - a.rows.length || a.supplier.localeCompare(b.supplier));
}

