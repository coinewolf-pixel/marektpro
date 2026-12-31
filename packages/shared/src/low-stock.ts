/** За сколько последних дней считаем скорость продаж. */
export const SALES_PACE_DAYS = 14;
/** Запас меньше этого числа дней — пора заказывать. */
const ENOUGH_DAYS = 3;
/** Пара случайных продаж ещё не скорость. */
const PACE_FROM_QTY = 3;

export interface StockAlert {
  level: "out" | "low";
  /** На сколько дней хватит при нынешних продажах; null — продаж мало, чтобы судить. */
  daysLeft: number | null;
}

/**
 * Заканчивается ли товар. Минимум, заданный владельцем, главный; если его нет, смотрим, как товар продаётся.
 * Товар, который не продают и которому не задан минимум, не тревожит: многие магазины остатки не ведут.
 */
export function stockAlert(input: { stockQty: number; minStockQty: number; soldQty: number; soldDays: number }): StockAlert | null {
  const { stockQty, minStockQty, soldQty } = input;
  if (stockQty <= 0) return soldQty > 0 || minStockQty > 0 ? { level: "out", daysLeft: 0 } : null;
  const perDay = soldQty >= PACE_FROM_QTY ? soldQty / Math.min(SALES_PACE_DAYS, Math.max(1, input.soldDays)) : 0;
  const days = perDay > 0 ? stockQty / perDay : null;
  if ((minStockQty > 0 && stockQty <= minStockQty) || (days !== null && days < ENOUGH_DAYS)) {
    return { level: "low", daysLeft: days === null ? null : Math.max(1, Math.round(days)) };
  }
  return null;
}

/**
 * Что показать кассиру у товара, который уже в чеке: заканчивается ли он и хватает ли его на складе.
 * Остаток меньше нуля бывает там, где склад не ведут: такой магазин не тревожим.
 */
export function cartStockNote(input: { stockQty: number; qty: number; alert?: StockAlert | null }): StockAlert | null {
  if (input.stockQty < 0) return null;
  return input.alert ?? (input.stockQty > 0 && input.qty > input.stockQty ? { level: "low", daysLeft: null } : null);
}
