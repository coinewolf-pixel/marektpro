import { roundMoney, sumMoney } from "@marketpro/shared";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { EXPENSE_KINDS, isExpenseKind, type ExpenseKind } from "./money-kinds";
import { dayOf, isQuarter, quarterOf, quarterPeriod, shiftQuarter, type Period } from "./period";
import { mutateDb, readDb } from "./persistence";
import { salesReport } from "./reports";
import { MAKE_TAX, TAX_DUE_DAY, turnoverTax, type TurnoverTax } from "./turnover-tax";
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
  /** Какая часть накладной это сырьё для своего производства. */
  makeAmd: number;
  counted: boolean;
}

/** Своё производство: та же выручка и расходы, но по другой ставке. */
export interface MakeTax extends TurnoverTax {
  salesAmd: number;
  extraSalesAmd: number;
  baseAmd: number;
  purchasesAmd: number;
  expensesAmd: number;
  extraCostsAmd: number;
  carriedAmd: number;
  costsAmd: number;
}

/** Куда идёт вид расхода: никуда, в торговлю или в производство. */
export type KindUse = "none" | "trade" | "make";

export interface TaxQuarterReport extends TurnoverTax {
  quarter: string;
  period: Period;
  /** null: магазин ничего не делает сам. Тогда всё остальное в расчёте и есть весь налог. */
  make: MakeTax | null;
  /** Торговля и производство вместе: эту сумму платят. */
  totalTaxAmd: number;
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
  expenses: Array<{ kind: ExpenseKind; amountAmd: number; counted: boolean; use: KindUse }>;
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
  const [sales, db] = await Promise.all([salesReport(storeId, period), readDb({ store: storeId, money: true, recipes: true, deliveries: { latest: { limit: ALL } } })]);
  // рецепт удалили позже: прошлый квартал, уже сданный, от этого не меняется
  const ownGoods = new Set(db.recipes.filter((r) => !r.deletedAt || dayOf(r.deletedAt) > period.to).map((r) => r.productId));
  const own = db.taxQuarters.find((row) => row.quarter === quarter);
  const inside = (day: string) => day >= period.from && day <= period.to;
  const live = new Map(db.deliveries.filter((d) => isPurchase(d) && !d.canceledAt).map((d) => [d.id, d]));
  // возврат поставщику уменьшает расход, только если сам приход считался; решение о приходе могло остаться в другом квартале
  const marks: Record<string, boolean> = Object.assign({}, ...db.taxQuarters.map((row) => row.marks));
  const counted = (d: Delivery): boolean => {
    const original = d.kind === "supplier_return" && d.originalId ? live.get(d.originalId) : undefined;
    return marks[d.id] ?? (original ? counted(original) : d.number.trim() !== "");
  };
  const bought = [...live.values()].filter((d) => inside(taxDay(d)));
  const rawPart = ownGoods.size > 0 ? await rawShare(storeId, bought.map((d) => d.id)) : new Map<string, number>();
  const signed = (d: Delivery) => (d.kind === "supplier_return" ? -d.totalAmd : d.totalAmd);
  const purchases = bought
    .map((d): TaxPurchase => ({ makeAmd: roundMoney(signed(d) * (rawPart.get(d.id) ?? 0)), id: d.id, day: taxDay(d), supplier: d.supplier, number: d.number, amountAmd: signed(d), counted: counted(d) }))
    .filter((row) => row.amountAmd !== 0)
    .sort((a, b) => b.day.localeCompare(a.day) || b.amountAmd - a.amountAmd);
  const spent = db.expenses.filter((e) => !e.canceledAt && inside(e.day));
  const making = ownGoods.size > 0;
  const useOf = (kind: ExpenseKind): KindUse => (making && own?.makeKinds.includes(kind) ? "make" : own?.kinds.includes(kind) ? "trade" : "none");
  const expenses = TAX_KINDS.map((kind) => ({ kind, amountAmd: sumMoney(spent.filter((e) => e.kind === kind).map((e) => e.amountAmd)), use: useOf(kind) })).filter((row) => row.amountAmd > 0).map((row) => ({ ...row, counted: row.use !== "none" }));
  const { extraSalesAmd = 0, extraCostsAmd = 0, carriedAmd = 0 } = own ?? {};
  const { salesAmd, returnsAmd, netAmd } = sales.totals;
  const madeAmd = sumMoney(sales.goods.filter((row) => ownGoods.has(row.productId)).map((row) => row.netAmd));
  const baseAmd = roundMoney(netAmd - madeAmd + extraSalesAmd);
  const bills = (isCounted: boolean, part: (row: TaxPurchase) => number) => sumMoney(purchases.filter((row) => row.counted === isCounted).map(part));
  const tradePart = (row: TaxPurchase) => roundMoney(row.amountAmd - row.makeAmd);
  const makePart = (row: TaxPurchase) => row.makeAmd;
  const spentOn = (use: KindUse) => sumMoney(expenses.filter((row) => row.use === use).map((row) => row.amountAmd));
  const purchasesAmd = bills(true, tradePart);
  const expensesAmd = spentOn("trade");
  const costsAmd = sumMoney([purchasesAmd, expensesAmd, extraCostsAmd, carriedAmd]);
  const tax = turnoverTax(baseAmd, costsAmd);
  const made = making ? makeTax() : null;
  function makeTax(): MakeTax {
    const { makeExtraSalesAmd: extraSales = 0, makeExtraCostsAmd: extraCosts = 0, makeCarriedAmd: carried = 0 } = own ?? {};
    const costs = [bills(true, makePart), spentOn("make"), extraCosts, carried] as const;
    const base = roundMoney(madeAmd + extraSales);
    return { salesAmd: madeAmd, extraSalesAmd: extraSales, baseAmd: base, purchasesAmd: costs[0], expensesAmd: costs[1], extraCostsAmd: extraCosts, carriedAmd: carried, costsAmd: sumMoney([...costs]), ...turnoverTax(base, sumMoney([...costs]), MAKE_TAX) };
  }
  // на сколько налог стал бы меньше, если бы документы были на все закупки
  const withDocs = turnoverTax(baseAmd, costsAmd + Math.max(0, bills(false, tradePart))).taxAmd + (made ? turnoverTax(made.baseAmd, made.costsAmd + Math.max(0, bills(false, makePart)), MAKE_TAX).taxAmd : 0);
  const totalTaxAmd = roundMoney(tax.taxAmd + (made?.taxAmd ?? 0));
  return {
    quarter, period, dueDay: `${quarterPeriod(shiftQuarter(quarter, 1)).from.slice(0, 8)}${TAX_DUE_DAY}`, open: period.to >= dayOf(Date.now()),
    salesAmd, returnsAmd, extraSalesAmd, baseAmd, purchases, purchasesAmd, expenses, expensesAmd, extraCostsAmd, carriedAmd, costsAmd, ...tax,
    make: made, totalTaxAmd, uncountedAmd: bills(false, (row) => row.amountAmd), couldSaveAmd: roundMoney(totalTaxAmd - withDocs),
  };
}

/** Какая доля накладной приходится на сырьё. Доставку и услуги из того же счёта делим так же. */
async function rawShare(storeId: string, ids: string[]): Promise<Map<string, number>> {
  const { stockMoves } = await readDb({ store: storeId, moves: { batches: ids } });
  const { products } = await readDb({ store: storeId, products: { ids: [...new Set(stockMoves.map((m) => m.productId))] } });
  const raw = new Set(products.filter((p) => p.isMaterial).map((p) => p.id));
  const sums = new Map<string, { all: number; raw: number }>();
  for (const m of stockMoves) {
    if (m.type === "writeoff") continue;
    const id = m.id.replace(/:\d+$/, "");
    const row = sums.get(id) ?? { all: 0, raw: 0 };
    const amount = m.qty * (m.costPriceAmd ?? 0);
    sums.set(id, { all: row.all + amount, raw: row.raw + (raw.has(m.productId) ? amount : 0) });
  }
  return new Map([...sums].map(([id, row]) => [id, row.all > 0 ? row.raw / row.all : 0]));
}

/** Остаток расходов прошлого квартала по данным программы: его предлагают, вписывает человек. */
export async function leftBefore(storeId: string, quarter: string): Promise<{ trade: number; make: number }> {
  const before = shiftQuarter(quarter, -1);
  const report = isQuarter(before) ? await quarterTax(storeId, before) : null;
  return { trade: report?.leftAmd ?? 0, make: report?.make?.leftAmd ?? 0 };
}

export interface TaxQuarterInput {
  quarter: string;
  extraSalesAmd?: number;
  extraCostsAmd?: number;
  carriedAmd?: number;
  makeExtraSalesAmd?: number;
  makeExtraCostsAmd?: number;
  makeCarriedAmd?: number;
  /** `use` главнее: старая страница присылает только `counted`. */
  kind?: { id: ExpenseKind; counted?: boolean; use?: KindUse };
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
      row = { id: newId(), storeId, quarter, extraSalesAmd: 0, extraCostsAmd: 0, carriedAmd: 0, kinds: [], makeKinds: [], makeExtraSalesAmd: 0, makeExtraCostsAmd: 0, makeCarriedAmd: 0, marks: {}, author: "", updatedAt: nowIso() } satisfies TaxQuarter;
      db.taxQuarters.push(row);
    }
    if (input.extraSalesAmd !== undefined) row.extraSalesAmd = amount(input.extraSalesAmd);
    if (input.extraCostsAmd !== undefined) row.extraCostsAmd = amount(input.extraCostsAmd);
    if (input.carriedAmd !== undefined) row.carriedAmd = amount(input.carriedAmd);
    for (const key of ["makeExtraSalesAmd", "makeExtraCostsAmd", "makeCarriedAmd"] as const) if (input[key] !== undefined) row[key] = amount(input[key]);
    if (kind) {
      const use = kind.use ?? (kind.counted ? "trade" : "none");
      const without = (ids: ExpenseKind[]) => ids.filter((id) => id !== kind.id);
      row.kinds = [...without(row.kinds), ...(use === "trade" ? [kind.id] : [])];
      row.makeKinds = [...without(row.makeKinds), ...(use === "make" ? [kind.id] : [])];
    }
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
