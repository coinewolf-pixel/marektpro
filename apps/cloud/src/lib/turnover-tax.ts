import { roundMoney } from "@marketpro/shared";

/**
 * Налог с оборота, Налоговый кодекс, ст. 258 (в редакции закона ՀՕ-285-Ն, с 01.01.2025).
 * Торговля, ч. 1, 2 и 7: 10 % от выручки минус 9,5 % расходов с документами, но не меньше 1 % выручки.
 * Своё производство, ч. 1, 3 и 7: 7 % минус 5 % расходов, но не меньше 3 %.
 * Расход, который из-за этого предела не пригодился, переходит дальше. Сдать и заплатить нужно до 20-го числа после квартала (ст. 261 и 262).
 */
export interface TaxRates {
  rate: number;
  cut: number;
  floor: number;
}
export const TRADE_TAX: TaxRates = { rate: 10, cut: 9.5, floor: 1 };
export const MAKE_TAX: TaxRates = { rate: 7, cut: 5, floor: 3 };
export const TAX_DUE_DAY = 20;

export interface TurnoverTax {
  grossAmd: number;
  cutAmd: number;
  taxAmd: number;
  /** Расходы, которые остаются на следующий квартал. */
  leftAmd: number;
  /** Расходов больше, чем можно вычесть: налог равен наименьшему. */
  atFloor: boolean;
}

export function turnoverTax(salesAmd: number, costsAmd: number, { rate, cut, floor }: TaxRates = TRADE_TAX): TurnoverTax {
  const sales = Math.max(0, salesAmd);
  const costs = Math.max(0, costsAmd);
  const grossAmd = roundMoney((sales * rate) / 100);
  const most = roundMoney(grossAmd - (sales * floor) / 100);
  const wanted = roundMoney((costs * cut) / 100);
  const atFloor = wanted > most;
  const cutAmd = atFloor ? most : wanted;
  return { grossAmd, cutAmd, taxAmd: roundMoney(grossAmd - cutAmd), leftAmd: atFloor ? roundMoney(costs - (most * 100) / cut) : 0, atFloor };
}
