import { lineMoney, roundQuantity } from "./money.js";

/** Товар, который отмеряют: у него дробное количество. Единицу на кассе могли вписать и по-русски. */
const MEASURED = new Set(["կգ", "գ", "լ", "մ", "кг", "г", "гр", "л", "м", "kg", "g", "l", "m"]);
/** Единицы, из которых выбирают в карточке товара. В чек уходит армянское значение. */
export const UNITS = ["հատ", "կգ", "գ", "լ", "մ"] as const;
const UNIT_WORDS: Record<string, string> = { "шт": "հատ", "шт.": "հատ", "кг": "կգ", "г": "գ", "гр": "գ", "л": "լ", "м": "մ" };
/** Единица, вписанная когда-то по-русски, становится такой же, как у остальных товаров. */
export const cleanUnit = (unit: string): string => UNIT_WORDS[unit.trim().toLowerCase()] ?? unit;

export const isMeasured = (unit: string): boolean => MEASURED.has(unit.trim().toLowerCase());

/** Больше одного чека не бывает; заодно штрихкод, попавший в поле веса, не станет тоннами. */
export const MAX_MEASURED_QTY = 9_999;

/** «3,250» и «3.250» одно и то же. Пустое и неполное поле это 0. */
export function parseDecimal(text: string): number {
  const value = Number(text.trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Оставляет в поле только число: цифры и один разделитель, не больше `decimals` знаков после него. */
export function cleanDecimal(text: string, decimals: number, whole = 7): string {
  const [head = "", ...tail] = text.replace(/[^\d.,]/g, "").split(/[.,]/);
  const start = head.slice(0, whole);
  return tail.length === 0 ? start : `${start || "0"}.${tail.join("").slice(0, decimals)}`;
}

/**
 * Сколько товара выходит на эту сумму. ՀԴՄ принимает количество до 3 знаков и сам умножает его на цену,
 * поэтому берём ближайший грамм, а сумму чека потом считаем от него: в чеке то же, что на экране.
 */
export function qtyForAmount(amountAmd: number, unitPriceAmd: number, discountPct = 0): number {
  const price = unitPriceAmd * (1 - discountPct / 100);
  if (!(amountAmd > 0) || !(price > 0)) return 0;
  return Math.max(0.001, roundQuantity(amountAmd / price));
}

export interface Measured {
  qty: number;
  /** Сумма, которая будет в чеке. */
  amountAmd: number;
}

/** Вписали вес или сумму, второе считается само. `null`: пока не из чего считать. */
export function measure(input: { qty: string } | { amount: string }, unitPriceAmd: number, discountPct = 0): Measured | null {
  const qty = "qty" in input ? roundQuantity(parseDecimal(input.qty)) : qtyForAmount(parseDecimal(input.amount), unitPriceAmd, discountPct);
  if (!(qty > 0) || qty > MAX_MEASURED_QTY) return null;
  return { qty, amountAmd: lineMoney(qty, unitPriceAmd, discountPct).totalAmd };
}
