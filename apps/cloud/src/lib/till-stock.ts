import { Prisma } from "@prisma/client";
import { SALES_PACE_DAYS, stockAlert, type StockAlert } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import type { Product } from "./types";

const DAY = 86_400_000;

export interface Pace {
  productId: string;
  qty: number;
  first: Date;
}

/** Сколько каждого товара продано с этого дня и когда была первая из этих продаж. */
export async function salesPace(storeId: string, branchId: string | null, since: Date): Promise<Pace[]> {
  if (prismaEnabled()) {
    return getPrismaClient().$queryRaw<Pace[]>`
      SELECT i."productId", SUM(i."qty")::float8 AS "qty", MIN(r."createdAt") AS "first"
      FROM "Receipt" r JOIN "ReceiptItem" i ON i."receiptId" = r."id"
      WHERE r."storeId" = ${storeId} AND r."createdAt" >= ${since} AND r."type"::text = 'sale'
        ${branchId ? Prisma.sql`AND r."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY i."productId"`;
  }
  const { receipts } = await readDb({ store: storeId, sales: { page: { limit: Number.MAX_SAFE_INTEGER } } });
  const found = new Map<string, Pace>();
  for (const receipt of receipts) {
    const at = new Date(receipt.createdAt);
    if (receipt.type !== "sale" || at < since || (branchId && receipt.branchId !== branchId)) continue;
    for (const item of receipt.items) {
      const row = found.get(item.productId) ?? { productId: item.productId, qty: 0, first: at };
      found.set(item.productId, { ...row, qty: row.qty + item.qty, first: at < row.first ? at : row.first });
    }
  }
  return [...found.values()];
}

/** Что заканчивается, для кассы на сайте: то же правило, что в программе. Ключ: товар. */
export async function tillStockAlerts(storeId: string, branchId: string | null, products: Product[], now = Date.now()): Promise<Record<string, StockAlert>> {
  const pace = new Map((await salesPace(storeId, branchId, new Date(now - SALES_PACE_DAYS * DAY))).map((row) => [row.productId, row]));
  return Object.fromEntries(
    products
      .flatMap((product): Array<[string, StockAlert]> => {
        const sold = pace.get(product.id);
        const alert = stockAlert({ stockQty: product.stockQty, minStockQty: product.minStockQty, soldQty: sold?.qty ?? 0, soldDays: sold ? (now - sold.first.getTime()) / DAY : 0 });
        return alert ? [[product.id, alert]] : [];
      })
      .sort(([, a], [, b]) => (a.daysLeft ?? 99) - (b.daysLeft ?? 99))
  );
}
