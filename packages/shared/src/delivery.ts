import { lineMoney, roundMoney, sumMoney } from "./money.js";

/** Шапка накладной поставщика. Всё необязательно: товар с рынка приходит и без бумаги. */
export interface DeliveryInfo {
  supplier: string;
  number: string;
  /** Дата на накладной, ГГГГ-ММ-ДД. */
  date: string | null;
}

export const EMPTY_DELIVERY: DeliveryInfo = { supplier: "", number: "", date: null };

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function cleanDelivery(input: unknown): DeliveryInfo {
  const raw = (input ?? {}) as Record<string, unknown>;
  const date = typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) && !Number.isNaN(Date.parse(raw.date)) ? raw.date : null;
  return { supplier: text(raw.supplier, 120), number: text(raw.number, 40), date };
}

interface PricedLine {
  qty: number;
  costPriceAmd?: number | null;
  /** Сумма строки из счёта поставщика. */
  sumAmd?: number | null;
}

/** 23 000 за 12 штук это 1916,67 за штуку, а 12 × 1916,67 = 23 000,04. Сумму из счёта берём, если она расходится с ценой только округлением. */
export function lineSum({ qty, costPriceAmd, sumAmd }: PricedLine): number {
  const byPrice = lineMoney(qty, costPriceAmd ?? 0, 0).totalAmd;
  return sumAmd != null && Math.abs(sumAmd - byPrice) <= qty * 0.005 + 0.011 ? roundMoney(sumAmd) : byPrice;
}

/** Сумма прихода по закупочным ценам. Строка без цены в сумму не входит. */
export function deliveryTotal(lines: PricedLine[]): number {
  return sumMoney(lines.map(lineSum));
}

/** «383,33», «383.33», «1 200». null: это не цена. */
export function parsePrice(value: string): number | null {
  const clean = value.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const price = roundMoney(Number(clean));
  return price <= 1_000_000_000 ? price : null;
}

/** Один и тот же поставщик, как бы его ни написали: без кавычек, пробелов и регистра. */
export const supplierKey = (name: string): string => name.toLowerCase().replace(/[\s"'«»„“”.,-]/g, "");
const key = supplierKey;

/** Та же накладная уже была: тот же поставщик и номер. Без номера сравнивать нечего. */
export function sameDelivery<T extends { supplier: string; number: string }>(known: readonly T[], info: DeliveryInfo): T | undefined {
  if (!key(info.number)) return undefined;
  return known.find((row) => key(row.number) === key(info.number) && key(row.supplier) === key(info.supplier));
}
