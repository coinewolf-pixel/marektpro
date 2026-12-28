/**
 * Деньги считаются так же, как в ՀԴՄ (руководство КГД v0.7.3, 4.5.4): суммы до 2 знаков, количество до 3,
 * каждый результат округляется к ближайшей сотой, 0.005 вверх. Поэтому итог в кассе и на чеке совпадает до лумы.
 */
export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  // 331.655 хранится в памяти как 331.65499…: без toFixed половина округлилась бы вниз
  const cents = Number((Math.abs(amount) * 100).toFixed(4));
  const rounded = Math.round(cents) / 100;
  return amount < 0 && rounded > 0 ? -rounded : rounded;
}

export function roundQuantity(qty: number): number {
  return Math.round(Number((qty * 1000).toFixed(4))) / 1000;
}

export function sumMoney(amounts: Iterable<number>): number {
  let total = 0;
  for (const amount of amounts) total += amount;
  return roundMoney(total);
}

export interface LineMoney {
  grossAmd: number;
  discountAmd: number;
  totalAmd: number;
}

export function lineMoney(qty: number, unitPriceAmd: number, discountPct: number): LineMoney {
  const grossAmd = roundMoney(qty * unitPriceAmd);
  const discountAmd = discountPct > 0 ? Math.min(grossAmd, roundMoney((grossAmd * discountPct) / 100)) : 0;
  return { grossAmd, discountAmd, totalAmd: roundMoney(grossAmd - discountAmd) };
}

export interface FiscalDiscount {
  discount: number;
  /** 1 — процент, 4 — сумма на всю строку. */
  discountType: 1 | 4;
}

/**
 * Скидка для ՀԴՄ. Процент аппарат считает сам, и на половине лумы его итог мог бы разойтись с кассой на 0.01
 * (чек с такой суммой он не примет). В этих редких случаях отправляем готовую сумму скидки.
 */
export function fiscalDiscount(qty: number, unitPriceAmd: number, discountPct: number): FiscalDiscount | null {
  const { discountAmd, totalAmd } = lineMoney(qty, unitPriceAmd, discountPct);
  if (discountAmd <= 0) return null;
  const rest = 1 - discountPct / 100;
  const exact = qty * unitPriceAmd;
  const device = [roundMoney(exact * rest), roundMoney(roundMoney(exact) * rest), roundMoney(exact - (exact * discountPct) / 100)];
  if (device.every((amount) => amount === totalAmd)) return { discount: roundMoney(discountPct), discountType: 1 };
  return { discount: discountAmd, discountType: 4 };
}
