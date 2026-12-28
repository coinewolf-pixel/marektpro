import { createHash } from "node:crypto";
import { prismaEnabled } from "./db-mode";
import { getPrismaClient } from "./prisma-client";

/**
 * Отпечаток товаров магазина. Склад в браузере спрашивает список каждые 10 секунд: пока отпечаток тот же,
 * сервер отвечает «без изменений», а не собирает и не шлёт тысячи строк заново.
 * Остаток и цена входят в отпечаток сами, чтобы не зависеть от того, обновили ли у товара время правки.
 */
export async function productsStamp(storeId: string, view: string): Promise<string | null> {
  if (!prismaEnabled()) return null;
  const client = getPrismaClient();
  const [goods, stock, branches] = await Promise.all([
    client.product.aggregate({ where: { storeId }, _count: true, _max: { updatedAt: true }, _sum: { salePriceAmd: true, stockQty: true } }),
    client.branchStock.aggregate({ where: { branch: { storeId } }, _count: true, _sum: { stockQty: true, minStockQty: true, salePriceAmd: true } }),
    client.branch.findMany({ where: { storeId }, orderBy: { id: "asc" } }),
  ]);
  return `W/"${createHash("sha1").update(JSON.stringify([view, goods, stock, branches])).digest("base64url")}"`;
}

/** Ответ со списком товаров: 304, если у браузера уже лежит такой же. */
export async function withProductsStamp(request: Request, storeId: string, view: string, build: () => Promise<unknown>): Promise<Response> {
  const stamp = await productsStamp(storeId, view);
  const headers: Record<string, string> = { "cache-control": "private, no-cache" };
  if (stamp) headers.etag = stamp;
  if (stamp && request.headers.get("if-none-match") === stamp) return new Response(null, { status: 304, headers });
  return new Response(JSON.stringify(await build()), { headers: { ...headers, "content-type": "application/json" } });
}
