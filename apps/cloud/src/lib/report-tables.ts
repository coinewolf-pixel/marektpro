import { roundMoney, roundQty, sumMoney } from "@marketpro/shared";
import type { Company, CompanySummary } from "./accountants";
import type { ExpiringRow } from "./expiry";
import { formatDateTime } from "./format";
import type { CloudI18nKey } from "./i18n";
import type { JournalRow } from "./journal";
import { changeText, noteText, titleText } from "./journal-text";
import type { MakeTax, TaxPurchase, TaxQuarterReport } from "./tax-quarter";
import type { MoneyReport } from "./money";
import { kindKey } from "./money-kinds";
import type { OrderRow } from "./order-list";
import { unitLabel } from "./units";
import type { CashierRow, DayRow, GoodsRow, PurchaseRow, SalesReport, StockRow, SupplierRow } from "./reports";
import type { StatementLine, SupplierBalance } from "./suppliers";
import type { Expense } from "./types";
import type { CellKind, Sheet } from "./xlsx-write";

/** Одна таблица на экран и на Excel: колонки описаны один раз, поэтому расходиться им негде. */
export interface Column<T> {
  label: CloudI18nKey;
  kind: CellKind;
  value: (row: T) => string | number | null;
  /** Складывается в строке «Итого». Количество разных товаров не складываем. */
  sum?: boolean;
  width?: number;
}

type Locale = "hy" | "ru";
type Translate = (key: CloudI18nKey) => string;

export const GOODS_GROUPS = ["product", "brand", "adg", "dep"] as const;
export type GoodsGroup = (typeof GOODS_GROUPS)[number];

export interface GoodsLine {
  key: string;
  name: string;
  note: string;
  soldQty: number | null;
  returnedQty: number | null;
  discountAmd: number;
  netAmd: number;
  costAmd: number | null;
  profitAmd: number | null;
}

/** У части товаров группы нет закупочной цены: складываем известное, о выручке без неё сказано над таблицей. */
const add = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : roundMoney(a + b));

/** Товары как есть или сложенные по фирме, коду ԱՏԳ или отделу ՀԴՄ. */
export function goodsLines(rows: GoodsRow[], by: GoodsGroup, locale: Locale, unit: (unit: string) => string): GoodsLine[] {
  const found = new Map<string, GoodsLine>();
  for (const row of rows) {
    const key = by === "product" ? `${row.productId}:${row.adgCode}:${row.dep}` : by === "brand" ? row.brand : by === "adg" ? row.adgCode : String(row.dep);
    const name = by === "product" ? (locale === "hy" ? row.nameHy : row.nameRu) || row.nameHy : key;
    const same = found.get(key);
    if (!same) {
      found.set(key, {
        key, name, note: by === "product" ? [unit(row.unit), row.adgCode, row.brand].filter(Boolean).join(" · ") : "",
        soldQty: by === "product" ? row.soldQty : null, returnedQty: by === "product" ? row.returnedQty : null,
        discountAmd: row.discountAmd, netAmd: row.netAmd, costAmd: row.costAmd, profitAmd: row.profitAmd,
      });
      continue;
    }
    same.discountAmd = roundMoney(same.discountAmd + row.discountAmd);
    same.netAmd = roundMoney(same.netAmd + row.netAmd);
    same.costAmd = add(same.costAmd, row.costAmd);
    same.profitAmd = add(same.profitAmd, row.profitAmd);
  }
  return [...found.values()].sort((a, b) => b.netAmd - a.netAmd);
}

const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const margin = (row: { costAmd: number | null; profitAmd: number | null }) => {
  const revenue = (row.costAmd ?? 0) + (row.profitAmd ?? 0);
  return row.profitAmd === null || revenue <= 0 ? null : row.profitAmd / revenue;
};

export function goodsColumns(by: GoodsGroup, canCost: boolean): Column<GoodsLine>[] {
  return [
    { label: by === "product" ? "rep.product" : by === "brand" ? "rep.brand" : by === "adg" ? "rep.adg" : "rep.dep", kind: "text", value: (r) => r.name, width: 38 },
    ...(by === "product"
      ? ([
          { label: "rep.sold", kind: "qty", value: (r) => r.soldQty },
          { label: "rep.returned", kind: "qty", value: (r) => r.returnedQty },
        ] as Column<GoodsLine>[])
      : []),
    { label: "rep.discount", kind: "money", value: (r) => r.discountAmd, sum: true },
    { label: "rep.net", kind: "money", value: (r) => r.netAmd, sum: true },
    ...(canCost
      ? ([
          { label: "rep.cost", kind: "money", value: (r) => r.costAmd, sum: true },
          { label: "rep.profit", kind: "money", value: (r) => r.profitAmd, sum: true },
          { label: "rep.margin", kind: "percent", value: margin },
        ] as Column<GoodsLine>[])
      : []),
  ];
}

export function dayColumns(rows: DayRow[]): Column<DayRow>[] {
  const several = new Set(rows.map((r) => r.branch)).size > 1;
  return [
    { label: "rep.day", kind: "text", value: (r) => day(r.day), width: 13 },
    ...(several ? ([{ label: "rep.branch", kind: "text", value: (r) => r.branch }] as Column<DayRow>[]) : []),
    { label: "rep.till", kind: "text", value: (r) => r.till },
    { label: "rep.receipts", kind: "int", value: (r) => r.receipts, sum: true },
    { label: "rep.numbers", kind: "text", value: (r) => (r.firstRseq === null ? "" : r.firstRseq === r.lastRseq ? String(r.firstRseq) : `${r.firstRseq}–${r.lastRseq}`) },
    { label: "rep.sales", kind: "money", value: (r) => r.salesAmd, sum: true },
    { label: "rep.returns", kind: "money", value: (r) => r.returnsAmd, sum: true },
    { label: "rep.cash", kind: "money", value: (r) => r.cashAmd, sum: true },
    { label: "rep.card", kind: "money", value: (r) => r.cardAmd, sum: true },
    ...(rows.some((r) => r.idramAmd !== 0) ? ([{ label: "dash.idram", kind: "money", value: (r) => r.idramAmd, sum: true }] as Column<DayRow>[]) : []),
    ...(rows.some((r) => r.prepaidAmd !== 0) ? ([{ label: "rep.prepaid", kind: "money", value: (r) => r.prepaidAmd, sum: true }] as Column<DayRow>[]) : []),
    ...(rows.some((r) => r.creditAmd !== 0) ? ([{ label: "rep.credit", kind: "money", value: (r) => r.creditAmd, sum: true }] as Column<DayRow>[]) : []),
    { label: "rep.net", kind: "money", value: (r) => r.netAmd, sum: true },
  ];
}

export const CASHIER_COLUMNS: Column<CashierRow>[] = [
  { label: "rep.cashier", kind: "text", value: (r) => r.name || "—", width: 28 },
  { label: "rep.sales", kind: "money", value: (r) => r.salesAmd, sum: true },
  { label: "rep.returns", kind: "money", value: (r) => r.returnsAmd, sum: true },
  { label: "rep.discount", kind: "money", value: (r) => r.discountAmd, sum: true },
  { label: "rep.net", kind: "money", value: (r) => r.netAmd, sum: true },
];

export function stockColumns(canCost: boolean, locale: Locale, unit: (unit: string) => string, rows: StockRow[] = []): Column<StockRow>[] {
  const qty = (label: CloudI18nKey, value: (r: StockRow) => number): Column<StockRow> => ({ label, kind: "qty", value });
  return [
    { label: "rep.product", kind: "text", value: (r) => (locale === "hy" ? r.nameHy : r.nameRu) || r.nameHy, width: 38 },
    { label: "rep.unit", kind: "text", value: (r) => unit(r.unit), width: 9 },
    qty("rep.opening", (r) => r.openingQty),
    qty("rep.received", (r) => r.receivedQty),
    ...(rows.some((r) => r.sentBackQty !== 0) ? [qty("rep.sentBack", (r) => r.sentBackQty)] : []),
    qty("rep.returned", (r) => r.returnedQty),
    qty("rep.sold", (r) => r.soldQty),
    qty("rep.writeoff", (r) => r.writtenOffQty),
    ...(rows.some((r) => r.movedQty !== 0) ? [qty("rep.moved", (r) => r.movedQty)] : []),
    ...(rows.some((r) => r.madeQty !== 0) ? [qty("rep.made", (r) => r.madeQty)] : []),
    qty("rep.counted", (r) => r.countedQty),
    qty("rep.closing", (r) => r.closingQty),
    ...(canCost ? ([{ label: "rep.closingCost", kind: "money", value: (r) => r.closingCostAmd, sum: true }] as Column<StockRow>[]) : []),
    { label: "rep.closingSale", kind: "money", value: (r) => r.closingSaleAmd, sum: true },
  ];
}

export const SUPPLIER_COLUMNS = (noName: string): Column<SupplierRow>[] => [
  { label: "rep.supplier", kind: "text", value: (r) => r.supplier || noName, width: 34 },
  { label: "rep.deliveries", kind: "int", value: (r) => r.deliveries, sum: true },
  { label: "rep.sum", kind: "money", value: (r) => r.totalAmd, sum: true },
];

export const PURCHASE_COLUMNS = (noName: string): Column<PurchaseRow>[] => [
  { label: "rep.received", kind: "text", value: (r) => day(new Date(Date.parse(r.createdAt) + 4 * 3_600_000).toISOString()), width: 13 },
  { label: "rep.supplier", kind: "text", value: (r) => r.supplier || noName, width: 34 },
  { label: "rep.invoice", kind: "text", value: (r) => r.number },
  { label: "rep.invoiceDate", kind: "text", value: (r) => (r.invoiceDate ? day(r.invoiceDate) : ""), width: 13 },
  { label: "rep.positions", kind: "int", value: (r) => r.positions },
  { label: "rep.sum", kind: "money", value: (r) => r.totalAmd, sum: true },
];

export const BALANCE_COLUMNS: Column<SupplierBalance>[] = [
  { label: "rep.supplier", kind: "text", value: (r) => r.name, width: 34 },
  { label: "sup.tin", kind: "text", value: (r) => r.tin, width: 12 },
  { label: "sup.received", kind: "money", value: (r) => r.receivedAmd, sum: true },
  { label: "sup.returned", kind: "money", value: (r) => r.returnedAmd, sum: true },
  { label: "sup.paid", kind: "money", value: (r) => r.paidAmd, sum: true },
  { label: "sup.debt", kind: "money", value: (r) => r.debtAmd, sum: true },
];

export const statementColumns = (t: Translate): Column<StatementLine>[] => [
  { label: "rep.day", kind: "text", value: (r) => day(r.day), width: 24 },
  {
    label: "sup.document", kind: "text", width: 40,
    value: (r) => [t(r.kind === "receive" ? "sup.kindReceive" : r.kind === "payment" ? (r.method === "bank" ? "sup.kindBank" : "sup.kindCash") : "sup.kindReturn"), r.number && `№ ${r.number}`, r.note].filter(Boolean).join(" · "),
  },
  { label: "sup.plus", kind: "money", value: (r) => r.plusAmd || null, sum: true },
  { label: "sup.minus", kind: "money", value: (r) => r.minusAmd || null, sum: true },
  { label: "sup.balance", kind: "money", value: (r) => r.balanceAmd },
];

/** Итог колонки. Если хоть у одной строки числа нет, сумма была бы неполной: её показываем, но помечаем рядом. */
/** Магазины бухгалтера: один ряд на магазин. */
export const COMPANY_COLUMNS: Column<Company & CompanySummary>[] = [
  { label: "admin.store", kind: "text", value: (r) => r.name, width: 34 },
  { label: "sup.tin", kind: "text", value: (r) => r.tin, width: 12 },
  { label: "acc.sales", kind: "money", value: (r) => r.salesAmd, sum: true },
  { label: "acc.returns", kind: "money", value: (r) => r.returnsAmd, sum: true },
  { label: "acc.net", kind: "money", value: (r) => r.netAmd, sum: true },
  { label: "rep.cash", kind: "money", value: (r) => r.cashAmd, sum: true },
  { label: "rep.card", kind: "money", value: (r) => r.cardAmd, sum: true },
  { label: "acc.cost", kind: "money", value: (r) => r.costAmd, sum: true },
  { label: "acc.expenses", kind: "money", value: (r) => r.expensesAmd, sum: true },
  { label: "acc.profit", kind: "money", value: (r) => r.profitAmd, sum: true },
  { label: "acc.debt", kind: "money", value: (r) => r.debtAmd, sum: true },
];

export function totalOf<T>(rows: T[], column: Column<T>): number | null {
  if (!column.sum) return null;
  const values = rows.map(column.value).filter((v): v is number => typeof v === "number");
  return column.kind === "money" ? sumMoney(values) : roundQty(values.reduce((a, b) => a + b, 0));
}

export function toSheet<T>(name: string, title: string[], rows: T[], columns: Column<T>[], t: Translate): Sheet {
  return {
    name,
    title,
    columns: columns.map((c) => ({ label: t(c.label), kind: c.kind, width: c.width })),
    rows: rows.map((row) => columns.map((c) => c.value(row))),
    total: rows.length > 0 ? columns.map((c, i) => (i === 0 ? t("rep.total") : totalOf(rows, c))) : undefined,
  };
}

/** Первый лист: главные числа периода одной колонкой. */
export function summarySheet(name: string, title: string[], totals: SalesReport["totals"], stock: StockRow[], canCost: boolean, t: Translate): Sheet {
  const rows: Array<[CloudI18nKey, number | null]> = [
    ["rep.sales", totals.salesAmd],
    ["rep.returns", totals.returnsAmd],
    ["rep.net", totals.netAmd],
    ["rep.cash", totals.cashAmd],
    ["rep.card", totals.cardAmd],
    ...(totals.idramAmd ? ([["dash.idram", totals.idramAmd]] as Array<[CloudI18nKey, number]>) : []),
    ...(totals.prepaidAmd ? ([["rep.prepaid", totals.prepaidAmd]] as Array<[CloudI18nKey, number]>) : []),
    ...(totals.advancesAmd ? ([["rep.advances", totals.advancesAmd]] as Array<[CloudI18nKey, number]>) : []),
    ...(totals.creditAmd ? ([["rep.credit", totals.creditAmd]] as Array<[CloudI18nKey, number]>) : []),
    ...(totals.debtPaidAmd ? ([["rep.debtPaid", totals.debtPaidAmd]] as Array<[CloudI18nKey, number]>) : []),
    ["rep.discount", totals.discountAmd],
    ["rep.receipts", totals.receipts],
    ...(canCost
      ? ([
          ["rep.cost", totals.costAmd],
          ["rep.profit", totals.profitAmd],
          ["rep.noCost", totals.noCostAmd],
          ["rep.closingCost", sumMoney(stock.map((r) => r.closingCostAmd ?? 0))],
        ] as Array<[CloudI18nKey, number | null]>)
      : []),
    ["rep.closingSale", sumMoney(stock.map((r) => r.closingSaleAmd))],
  ];
  return { name, title, columns: [{ label: t("rep.metric"), kind: "text", width: 44 }, { label: t("rep.value"), kind: "money", width: 18 }], rows: rows.map(([key, value]) => [t(key), value]) };
}

/** Строка расчёта чистой прибыли: минус вычитается. */
export interface MoneyRow {
  key: string;
  label: CloudI18nKey;
  amountAmd: number;
  strong?: boolean;
}

export function moneyRows(report: MoneyReport): MoneyRow[] {
  const loss = (key: string, label: CloudI18nKey, amountAmd: number): MoneyRow[] => (amountAmd === 0 ? [] : [{ key, label, amountAmd: -amountAmd }]);
  return [
    { key: "net", label: "mon.revenue", amountAmd: report.netAmd },
    ...loss("nocost", "mon.noCost", report.noCostAmd),
    ...loss("cost", "mon.cost", report.costAmd),
    { key: "gross", label: "mon.salesProfit", amountAmd: report.salesProfitAmd, strong: true },
    ...loss("writeoff", "mon.writeoff", report.writeoffAmd),
    ...loss("count", report.countLossAmd > 0 ? "mon.countLoss" : "mon.countGain", report.countLossAmd),
    ...report.expenses.map((row): MoneyRow => ({ key: row.kind, label: kindKey(row.kind), amountAmd: -row.amountAmd })),
    { key: "profit", label: "mon.profit", amountAmd: report.profitAmd, strong: true },
  ];
}

export const EXPENSE_COLUMNS = (t: Translate): Column<Expense>[] => [
  { label: "mon.day", kind: "text", value: (r) => day(r.day), width: 13 },
  { label: "mon.kind", kind: "text", value: (r) => t(kindKey(r.kind)), width: 26 },
  { label: "sup.method", kind: "text", value: (r) => t(r.method === "cash" ? "sup.cash" : "sup.bank"), width: 12 },
  { label: "sup.note", kind: "text", value: (r) => r.note, width: 44 },
  { label: "mon.author", kind: "text", value: (r) => r.author, width: 20 },
  { label: "sup.amount", kind: "money", value: (r) => r.amountAmd, sum: true },
];

export function moneySheet(name: string, title: string[], report: MoneyReport, t: Translate): Sheet {
  return {
    name, title, columns: [{ label: name, kind: "text", width: 40 }, { label: t("sup.amount"), kind: "money", width: 18 }],
    rows: [...moneyRows(report).map((row) => [t(row.label), row.amountAmd]), [null, null], [t("mon.suppliersPaid"), report.suppliersAmd]],
  };
}

/** Расчёт налога с оборота по строкам. Возвраты и вычет с минусом. */
export function taxRows(report: TaxQuarterReport): MoneyRow[] {
  return [
    { key: "sales", label: "rep.sales", amountAmd: report.salesAmd },
    { key: "returns", label: "rep.returns", amountAmd: -report.returnsAmd },
    ...(report.make ? [{ key: "own", label: "tq.own" as const, amountAmd: -report.make.salesAmd }] : []),
    { key: "extraSalesAmd", label: "tq.extraSales", amountAmd: report.extraSalesAmd },
    { key: "base", label: "mon.revenue", amountAmd: report.baseAmd, strong: true },
    { key: "purchases", label: "tq.purchases", amountAmd: report.purchasesAmd },
    { key: "expenses", label: "tq.expenses", amountAmd: report.expensesAmd },
    { key: "extraCostsAmd", label: "tq.extraCosts", amountAmd: report.extraCostsAmd },
    { key: "carriedAmd", label: "tq.carried", amountAmd: report.carriedAmd },
    { key: "costs", label: "tq.costs", amountAmd: report.costsAmd, strong: true },
    { key: "gross", label: "tq.gross", amountAmd: report.grossAmd },
    { key: "cut", label: "tq.cut", amountAmd: -report.cutAmd },
    { key: "left", label: "tq.left", amountAmd: report.leftAmd },
    { key: "tax", label: report.make ? "tq.tradeTax" : "tq.tax", amountAmd: report.taxAmd, strong: true },
  ];
}

/** Тот же расчёт для своего производства. Ключи совпадают с полями, которые вписывает человек. */
export function makeTaxRows(make: MakeTax): MoneyRow[] {
  return [
    { key: "sales", label: "tq.makeSales", amountAmd: make.salesAmd },
    { key: "makeExtraSalesAmd", label: "tq.extraSales", amountAmd: make.extraSalesAmd },
    { key: "base", label: "mon.revenue", amountAmd: make.baseAmd, strong: true },
    { key: "purchases", label: "tq.makePurchases", amountAmd: make.purchasesAmd },
    { key: "expenses", label: "tq.makeExpenses", amountAmd: make.expensesAmd },
    { key: "makeExtraCostsAmd", label: "tq.extraCosts", amountAmd: make.extraCostsAmd },
    { key: "makeCarriedAmd", label: "tq.carried", amountAmd: make.carriedAmd },
    { key: "costs", label: "tq.costs", amountAmd: make.costsAmd, strong: true },
    { key: "gross", label: "tq.makeGross", amountAmd: make.grossAmd },
    { key: "cut", label: "tq.makeCut", amountAmd: -make.cutAmd },
    { key: "left", label: "tq.left", amountAmd: make.leftAmd },
    { key: "tax", label: "tq.makeTax", amountAmd: make.taxAmd, strong: true },
  ];
}

const USE_LABEL = { none: "tq.no", trade: "tq.useTrade", make: "tq.useMake" } as const;

export function taxSheet(name: string, title: string[], report: TaxQuarterReport, t: Translate): Sheet {
  const kinds = report.expenses.map((row) => [`${t(kindKey(row.kind))}: ${t(report.make ? USE_LABEL[row.use] : row.counted ? "tq.yes" : "tq.no")}`, row.amountAmd]);
  const lines = (rows: MoneyRow[]) => rows.map((row) => [t(row.label), row.amountAmd]);
  return {
    name, title, columns: [{ label: name, kind: "text", width: 58 }, { label: t("sup.amount"), kind: "money", width: 18 }],
    rows: [...(report.make ? [[t("tq.tradeTitle"), null]] : []), ...lines(taxRows(report)), ...(report.make ? [[null, null], [t("tq.makeTitle"), null], ...lines(makeTaxRows(report.make)), [null, null], [t("tq.total"), report.totalTaxAmd]] : []), ...(kinds.length > 0 ? [[null, null], [t("tq.kindsTitle"), null], ...kinds] : []), [null, null], [t("tq.note"), null]],
  };
}

export const TAX_PURCHASE_COLUMNS = (t: Translate): Column<TaxPurchase>[] => [
  { label: "mon.day", kind: "text", value: (r) => day(r.day), width: 13 },
  { label: "mon.supplierName", kind: "text", value: (r) => r.supplier, width: 36 },
  { label: "tq.number", kind: "text", value: (r) => r.number || t("tq.noNumber"), width: 20 },
  { label: "tq.counted", kind: "text", value: (r) => t(r.counted ? "tq.yes" : "tq.no"), width: 12 },
  { label: "sup.amount", kind: "money", value: (r) => r.amountAmd, sum: true },
];

const named = (locale: Locale) => (r: { nameHy: string; nameRu: string }) => (locale === "hy" ? r.nameHy : r.nameRu) || r.nameHy;
const dotted = (day: string) => day.split("-").reverse().join(".");

export const EXPIRY_COLUMNS = (t: Translate, locale: Locale, canCost: boolean): Column<ExpiringRow>[] => [
  { label: "products.name", kind: "text", value: named(locale), width: 42 },
  { label: "exp.barcode", kind: "text", value: (r) => r.barcode, width: 18 },
  { label: "exp.until", kind: "text", value: (r) => dotted(r.expiresOn), width: 14 },
  { label: "exp.daysLeft", kind: "int", value: (r) => r.daysLeft },
  { label: "exp.onShelf", kind: "qty", value: (r) => r.leftQty },
  { label: "products.unit", kind: "text", value: (r) => unitLabel(r.unit, t), width: 10 },
  ...(canCost ? [{ label: "exp.cost", kind: "money", value: (r: ExpiringRow) => r.costAmd, sum: true } as const] : []),
  { label: "receive.branch", kind: "text", value: (r) => r.branch, width: 22 },
];

export const ORDER_COLUMNS = (t: Translate, locale: Locale, canCost: boolean): Column<OrderRow & { supplier: string }>[] => [
  { label: "delivery.supplier", kind: "text", value: (r) => r.supplier, width: 28 },
  { label: "products.name", kind: "text", value: named(locale), width: 42 },
  { label: "exp.barcode", kind: "text", value: (r) => r.barcode, width: 18 },
  { label: "products.stock", kind: "qty", value: (r) => r.stockQty },
  { label: "ord.perDay", kind: "qty", value: (r) => r.perDay || null },
  { label: "ord.qty", kind: "qty", value: (r) => r.qty },
  { label: "products.unit", kind: "text", value: (r) => unitLabel(r.unit, t), width: 10 },
  ...(canCost
    ? ([
        { label: "products.cost", kind: "money", value: (r) => r.costPriceAmd },
        { label: "delivery.sum", kind: "money", value: (r) => r.sumAmd, sum: true },
      ] as Column<OrderRow & { supplier: string }>[])
    : []),
];

export const JOURNAL_COLUMNS = (t: Translate): Column<JournalRow>[] => [
  { label: "jr.at", kind: "text", value: (r) => formatDateTime(r.at), width: 18 },
  { label: "jr.who", kind: "text", value: (r) => r.who || r.till, width: 22 },
  { label: "jr.what", kind: "text", value: (r) => t(`jr.${r.kind}`), width: 28 },
  { label: "jr.title", kind: "text", value: (r) => titleText(r, t), width: 38 },
  { label: "jr.details", kind: "text", value: (r) => [...r.changes.map((c) => changeText(c, t)), noteText(r, t)].filter(Boolean).join("; "), width: 48 },
  { label: "jr.place", kind: "text", value: (r) => [r.branch, r.till].filter(Boolean).join(", "), width: 20 },
  { label: "sup.amount", kind: "money", value: (r) => r.amountAmd },
];
