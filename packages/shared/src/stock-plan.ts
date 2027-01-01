import { roundQty } from "./receiving.js";

/** За сколько последних дней считаем, сколько товара уходит: по ним заказывают. */
export const ORDER_PACE_DAYS = 28;
/** Товар продаётся меньше недели: делить на один-два дня значило бы заказать вагон. */
const ORDER_MIN_DAYS = 7;
/** Пара случайных продаж ещё не спрос. */
const ORDER_FROM_QTY = 3;

export const ORDER_DAYS = [3, 7, 14, 30] as const;

/** Сколько уходит за день. 0: продаж мало, чтобы судить. */
export function salesPerDay(soldQty: number, soldDays: number): number {
  return soldQty >= ORDER_FROM_QTY ? soldQty / Math.min(ORDER_PACE_DAYS, Math.max(ORDER_MIN_DAYS, soldDays)) : 0;
}

/**
 * Сколько заказать, чтобы хватило на `days` дней и осталось не меньше минимума из карточки.
 * Остаток меньше нуля бывает там, где склад не ведут: считаем, что товара нет.
 */
export function orderQty(input: { stockQty: number; minStockQty: number; perDay: number; days: number; unit: string }): number {
  const need = Math.max(input.perDay * input.days, input.minStockQty) - Math.max(0, input.stockQty);
  if (need <= 0) return 0;
  // 2.0000000004 не должно стать тремя
  const clean = Number(need.toFixed(6));
  return input.unit === "հատ" ? Math.ceil(clean) : Math.ceil(Number((clean * 10).toFixed(5))) / 10;
}

export interface DatedBatch {
  id: string;
  expiresOn: string;
  qty: number;
}

/**
 * Сколько от каждой партии ещё на полке. Касса не знает, какую пачку продали, поэтому считаем,
 * что раньше уходит та, у которой срок ближе: остаток товара раскладывается с самых поздних сроков.
 */
export function batchesLeft<T extends DatedBatch>(batches: readonly T[], stockQty: number): Array<T & { leftQty: number }> {
  let rest = Math.max(0, stockQty);
  return [...batches]
    .sort((a, b) => b.expiresOn.localeCompare(a.expiresOn))
    .map((batch) => {
      const leftQty = roundQty(Math.min(batch.qty, rest));
      rest = roundQty(rest - leftQty);
      return { ...batch, leftQty };
    })
    .reverse();
}
