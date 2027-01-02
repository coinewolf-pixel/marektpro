import { roundMoney } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";

export interface ShiftSums {
  salesCount: number;
  salesAmd: number;
  /** Наличные и карта за вычетом возвратов. */
  cashAmd: number;
  cardAmd: number;
  returnsAmd: number;
  /** Авансы за заказы за вычетом возвращённых; уже внутри `cashAmd` и `cardAmd`. */
  advancesAmd: number;
  /** Внесено минус изъято. */
  cashOpsAmd: number;
}

const empty = (): ShiftSums => ({ salesCount: 0, salesAmd: 0, cashAmd: 0, cardAmd: 0, returnsAmd: 0, advancesAmd: 0, cashOpsAmd: 0 });

/** Итоги смен. Складывает сама база: у магазина за месяц тысячи чеков, тащить их на сайт ради суммы незачем. */
export async function shiftSums(storeId: string, shiftIds: string[]): Promise<Map<string, ShiftSums>> {
  const sums = new Map(shiftIds.map((id) => [id, empty()]));
  const addReceipts = (shiftId: string, type: string, row: { count: number; total: number; cash: number; card: number }) => {
    const sum = sums.get(shiftId);
    if (!sum) return;
    const sign = type === "return" ? -1 : 1;
    if (sign < 0) sum.returnsAmd = roundMoney(sum.returnsAmd + row.total);
    else {
      sum.salesCount += row.count;
      sum.salesAmd = roundMoney(sum.salesAmd + row.total);
    }
    sum.cashAmd = roundMoney(sum.cashAmd + sign * row.cash);
    sum.cardAmd = roundMoney(sum.cardAmd + sign * row.card);
  };
  /** Аванс лежит в кассе с того дня, как его взяли, хотя продажи ещё нет. */
  const addAdvance = (shiftId: string, back: boolean, cash: number, card: number) => {
    const sum = sums.get(shiftId);
    if (!sum) return;
    sum.advancesAmd = roundMoney(sum.advancesAmd + (back ? -1 : 1) * (cash + card));
    sum.cashAmd = roundMoney(sum.cashAmd + (back ? -cash : cash));
    sum.cardAmd = roundMoney(sum.cardAmd + (back ? -card : card));
  };
  if (shiftIds.length === 0) return sums;
  if (prismaEnabled()) {
    const client = getPrismaClient();
    const [receipts, ops, advances] = await Promise.all([
      client.receipt.groupBy({ by: ["shiftId", "type"], where: { storeId, shiftId: { in: shiftIds } }, _count: true, _sum: { totalAmd: true, cashAmd: true, cardAmd: true } }),
      client.cashOp.groupBy({ by: ["shiftId", "isCashIn"], where: { storeId, shiftId: { in: shiftIds } }, _sum: { amountAmd: true } }),
      client.advance.groupBy({ by: ["shiftId", "returnOf"], where: { storeId, shiftId: { in: shiftIds } }, _sum: { cashAmd: true, cardAmd: true } }),
    ]);
    for (const r of receipts) addReceipts(r.shiftId, r.type, { count: r._count, total: Number(r._sum.totalAmd ?? 0), cash: Number(r._sum.cashAmd ?? 0), card: Number(r._sum.cardAmd ?? 0) });
    for (const op of ops) sums.get(op.shiftId)!.cashOpsAmd += (op.isCashIn ? 1 : -1) * (op._sum.amountAmd ?? 0);
    for (const row of advances) addAdvance(row.shiftId, row.returnOf !== null, Number(row._sum.cashAmd ?? 0), Number(row._sum.cardAmd ?? 0));
    return sums;
  }
  const db = await readDb({ store: storeId, sales: { closing: shiftIds } });
  for (const r of db.receipts) addReceipts(r.shiftId, r.type, { count: 1, total: r.totalAmd, cash: r.cashAmd, card: r.cardAmd });
  for (const a of db.advances) addAdvance(a.shiftId, a.returnOf !== null, a.cashAmd, a.cardAmd);
  for (const op of db.cashOps) {
    const sum = sums.get(op.shiftId);
    if (sum) sum.cashOpsAmd += (op.isCashIn ? 1 : -1) * op.amountAmd;
  }
  return sums;
}
