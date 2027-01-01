import { roundMoney, sumMoney } from "@marketpro/shared";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { EXPENSE_KINDS, isExpenseKind, type ExpenseKind } from "./money-kinds";
import { dayOf, isQuarter, quarterOf, quarterPeriod, shiftQuarter, type Period } from "./period";
import { mutateDb, readDb } from "./persistence";
import { salesReport } from "./reports";
import { TRADE_TAX, turnoverTax, type TurnoverTax } from "./turnover-tax";
import type { Delivery, TaxQuarter, TaxRegime } from "./types";

const ALL = 1_000_000;
const MOST = 10_000_000_000;
/** Налоги расходом магазина для этого расчёта не бывают. */
export const TAX_KINDS: readonly ExpenseKind[] = EXPENSE_KINDS.filter((kind) => kind !== "taxes");

export interface TaxPurchase {
  id: string;
  day: string;
  supplier: string;
  number: string;
  /** Возврат поставщику с минусом. */
  amountAmd: number;
  counted: boolean;
}

export interface TaxQuarterReport extends TurnoverTax {
  quarter: string;
  period: Period;
  /** До какого дня сдать и заплатить. */
  dueDay: string;
  /** Квартал ещё идёт, суммы изменятся. */
  open: boolean;
  salesAmd: number;
  returnsAmd: number;
  extraSalesAmd: number;
  baseAmd: number;
  purchases: TaxPurchase[];
  purchasesAmd: number;
  expenses: Array<{ kind: ExpenseKind; amountAmd: number; counted: boolean }>;
  expensesAmd: number;
  extraCostsAmd: number;
  carriedAmd: number;
  costsAmd: number;
  /** Приходы, которые не считаются, и сколько налога они бы сняли. */
  uncountedAmd: number;
  couldSaveAmd: number;
}

/** Покупка или возврат поставщику. Инвентаризация и перемещение между своими точками расходом не бывают. */
const isPurchase = (d: Delivery) => d.kind === "receive" || d.kind === "supplier_return";
const taxDay = (d: Delivery) => d.invoiceDate || dayOf(d.createdAt);

export async function quarterTax(storeId: string, quarter: string): Promise<TaxQuarterReport> {
  const period = quarterPeriod(quarter);
  const [sales, db] = await Promise.all([salesReport(storeId, period), readDb({ store: storeId, money: true, deliveries: { latest: { limit: ALL } } })]);
  const own = db.taxQuarters.find((row) => row.quarter === quarter);
  const inside = (day: string) => day >= period.from && day <= period.to;
  const live = new Map(db.deliveries.filter((d) => isPurchase(d) && !d.canceledAt).map((d) => [d.id, d]));
  // возврат поставщику уменьшает расход, только если сам приход считался; решение о приходе могло остаться в другом квартале
  const marks: Record<string, boolean> = Object.assign({}, ...db.taxQuarters.map((row) => row.marks));
  const counted = (d: Delivery): boolean => {
    const original = d.kind === "supplier_return" && d.originalId ? live.get(d.originalId) : undefined;
    return marks[d.id] ?? (original ? counted(original) : d.number.trim() !== "");
  };
  const purchases = [...live.values()]
    .filter((d) => inside(taxDay(d)))
    .map((d): TaxPurchase => ({ id: d.id, day: taxDay(d), supplier: d.supplier, number: d.number, amountAmd: d.kind === "supplier_return" ? -d.totalAmd : d.totalAmd, counted: counted(d) }))
    .filter((row) => row.amountAmd !== 0)
    .sort((a, b) => b.day.localeCompare(a.day) || b.amountAmd - a.amountAmd);
  const spent = db.expenses.filter((e) => !e.canceledAt && inside(e.day));
  const expenses = TAX_KINDS.map((kind) => ({ kind, amountAmd: sumMoney(spent.filter((e) => e.kind === kind).map((e) => e.amountAmd)), counted: own?.kinds.includes(kind) ?? false })).filter((row) => row.amountAmd > 0);
  const { extraSalesAmd = 0, extraCostsAmd = 0, carriedAmd = 0 } = own ?? {};
  const { salesAmd, returnsAmd, netAmd } = sales.totals;
  const baseAmd = roundMoney(netAmd + extraSalesAmd);
  const purchasesAmd = sumMoney(purchases.filter((row) => row.counted).map((row) => row.amountAmd));
  const uncountedAmd = sumMoney(purchases.filter((row) => !row.counted).map((row) => row.amountAmd));
  const expensesAmd = sumMoney(expenses.filter((row) => row.counted).map((row) => row.amountAmd));
  const costsAmd = sumMoney([purchasesAmd, expensesAmd, extraCostsAmd, carriedAmd]);
  const tax = turnoverTax(baseAmd, costsAmd);
  return {
    quarter, period, dueDay: `${quarterPeriod(shiftQuarter(quarter, 1)).from.slice(0, 8)}${TRADE_TAX.dueDay}`, open: period.to >= dayOf(Date.now()),
    salesAmd, returnsAmd, extraSalesAmd, baseAmd, purchases, purchasesAmd, expenses, expensesAmd, extraCostsAmd, carriedAmd, costsAmd, ...tax,
    uncountedAmd, couldSaveAmd: roundMoney(tax.taxAmd - turnoverTax(baseAmd, costsAmd + Math.max(0, uncountedAmd)).taxAmd),
  };
}

/** Остаток расходов прошлого квартала по данным программы: его предлагают, вписывает человек. */
export async function leftBefore(storeId: string, quarter: string): Promise<number> {
  const before = shiftQuarter(quarter, -1);
  return isQuarter(before) ? (await quarterTax(storeId, before)).leftAmd : 0;
}

export interface TaxQuarterInput {
  quarter: string;
  extraSalesAmd?: number;
  extraCostsAmd?: number;
  carriedAmd?: number;
  kind?: { id: ExpenseKind; counted: boolean };
  mark?: { id: string; counted: boolean };
}

const amount = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MOST) throw new DomainError("invalid_amount", 400, "Ստուգեք գումարը", "Проверьте сумму");
  return roundMoney(value);
};

/** Меняет только то, что прислали: галочку и сумму могут поставить с разных экранов. */
export async function saveTaxQuarter(storeId: string, input: TaxQuarterInput, author: string): Promise<void> {
  const { quarter, kind, mark } = input;
  if (!isQuarter(quarter) || quarter > quarterOf(dayOf(Date.now()))) throw new DomainError("invalid_period", 400);
  if (kind && (!isExpenseKind(kind.id) || !TAX_KINDS.includes(kind.id))) throw new DomainError("invalid_kind", 400);
  await mutateDb({ store: storeId, money: true, ...(mark ? { deliveries: { ids: [String(mark.id)] } } : {}) }, (db) => {
    if (mark && !db.deliveries.some((d) => d.id === mark.id && isPurchase(d))) throw new DomainError("not_found", 404);
    let row = db.taxQuarters.find((r) => r.quarter === quarter);
    if (!row) {
      row = { id: newId(), storeId, quarter, extraSalesAmd: 0, extraCostsAmd: 0, carriedAmd: 0, kinds: [], marks: {}, author: "", updatedAt: nowIso() } satisfies TaxQuarter;
      db.taxQuarters.push(row);
    }
    if (input.extraSalesAmd !== undefined) row.extraSalesAmd = amount(input.extraSalesAmd);
    if (input.extraCostsAmd !== undefined) row.extraCostsAmd = amount(input.extraCostsAmd);
    if (input.carriedAmd !== undefined) row.carriedAmd = amount(input.carriedAmd);
    if (kind) row.kinds = [...row.kinds.filter((id) => id !== kind.id), ...(kind.counted ? [kind.id] : [])];
    if (mark) row.marks = { ...row.marks, [mark.id]: Boolean(mark.counted) };
    row.author = author.slice(0, 120);
    row.updatedAt = nowIso();
  });
}

const REGIMES: readonly TaxRegime[] = ["turnover", "vat", "micro"];

export async function setTaxRegime(storeId: string, regime: unknown): Promise<void> {
  if (!REGIMES.includes(regime as TaxRegime)) throw new DomainError("invalid_action", 400);
  await mutateDb({ store: storeId }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) throw new DomainError("not_found", 404);
    store.taxRegime = regime as TaxRegime;
  });
}
