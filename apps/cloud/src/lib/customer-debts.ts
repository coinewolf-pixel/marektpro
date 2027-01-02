import { roundMoney } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";

/** Продажа в долг увеличивает долг, возврат товара и оплата уменьшают. Отрицательный долг: заплатили вперёд. */
export async function customerDebts(storeId: string): Promise<Record<string, number>> {
  const sums = new Map<string, number>();
  const add = (id: string | null | undefined, amountAmd: number) => {
    if (id) sums.set(id, (sums.get(id) ?? 0) + amountAmd);
  };
  if (prismaEnabled()) {
    const client = getPrismaClient();
    const [receipts, payments] = await Promise.all([
      client.receipt.groupBy({ by: ["customerId", "type"], where: { storeId, creditAmd: { gt: 0 } }, _sum: { creditAmd: true } }),
      client.$queryRaw<Array<{ id: string; sum: number }>>`
        SELECT "customerId" AS "id", SUM(("cashAmd" + "cardAmd") * CASE WHEN "returnOf" IS NULL THEN 1 ELSE -1 END)::float8 AS "sum"
        FROM "Advance" WHERE "storeId" = ${storeId} AND "orderId" IS NULL AND "customerId" IS NOT NULL GROUP BY "customerId"`,
    ]);
    for (const row of receipts) add(row.customerId, Number(row._sum.creditAmd ?? 0) * (row.type === "sale" ? 1 : -1));
    for (const row of payments) add(row.id, -row.sum);
  } else {
    const db = await readDb({ store: storeId, sales: { page: { limit: Number.MAX_SAFE_INTEGER } }, advances: true });
    for (const r of db.receipts) add(r.customerId, (r.creditAmd ?? 0) * (r.type === "sale" ? 1 : -1));
    for (const a of db.advances) if (!a.orderId) add(a.customerId, (a.cashAmd + a.cardAmd) * (a.returnOf === null ? -1 : 1));
  }
  return Object.fromEntries([...sums].map(([id, sum]) => [id, roundMoney(sum)] as const).filter(([, sum]) => sum !== 0).sort(([a], [b]) => a.localeCompare(b)));
}

export interface DebtRow {
  id: string;
  at: string;
  kind: "sale" | "return" | "payment" | "paymentReturn";
  /** Номер чека на ՀԴՄ. */
  rseq: number | null;
  /** Плюс: стал должен больше. */
  amountAmd: number;
  /** Долг после этой записи. */
  leftAmd: number;
}

/** Из чего сложился долг: новые записи сверху. */
export async function debtHistory(storeId: string, customerId: string): Promise<DebtRow[]> {
  const rows: Array<Omit<DebtRow, "leftAmd">> = [];
  const sale = (r: { id: string; type: string; hdmRseq: number | null }, at: string, creditAmd: number) =>
    rows.push({ id: r.id, at, kind: r.type === "sale" ? "sale" : "return", rseq: r.hdmRseq, amountAmd: r.type === "sale" ? creditAmd : -creditAmd });
  const payment = (a: { id: string; returnOf: string | null; hdmRseq: number | null }, at: string, sum: number) =>
    rows.push({ id: a.id, at, kind: a.returnOf === null ? "payment" : "paymentReturn", rseq: a.hdmRseq, amountAmd: a.returnOf === null ? -sum : sum });
  if (prismaEnabled()) {
    const client = getPrismaClient();
    const [receipts, payments] = await Promise.all([
      client.receipt.findMany({ where: { storeId, customerId, creditAmd: { gt: 0 } } }),
      client.advance.findMany({ where: { storeId, customerId, orderId: null } }),
    ]);
    for (const r of receipts) sale(r, r.createdAt.toISOString(), Number(r.creditAmd));
    for (const a of payments) payment(a, a.createdAt.toISOString(), Number(a.cashAmd) + Number(a.cardAmd));
  } else {
    const db = await readDb({ store: storeId, sales: { page: { limit: Number.MAX_SAFE_INTEGER } }, advances: true });
    for (const r of db.receipts) if (r.customerId === customerId && (r.creditAmd ?? 0) > 0) sale(r, r.createdAt, r.creditAmd!);
    for (const a of db.advances) if (a.customerId === customerId && !a.orderId) payment(a, a.createdAt, a.cashAmd + a.cardAmd);
  }
  let left = 0;
  return rows
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((row): DebtRow => ({ ...row, amountAmd: roundMoney(row.amountAmd), leftAmd: (left = roundMoney(left + row.amountAmd)) }))
    .reverse();
}
