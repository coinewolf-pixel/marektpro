import { roundMoney } from "@marketpro/shared";

/**
 * Налог с оборота у торговли, Налоговый кодекс, ст. 258, ч. 1, 2 и 7: 10 % от выручки минус 9,5 % расходов
 * с документами, но не меньше 1 % выручки. Расход, который из-за этого предела не пригодился, переходит дальше.
 * Сдать и заплатить нужно до 20-го числа после квартала (ст. 261 и 262).
 */
export const TRADE_TAX = { rate: 10, cut: 9.5, floor: 1, dueDay: 20 } as const;

export interface TurnoverTax {
  grossAmd: number;
  cutAmd: number;
  taxAmd: number;
  /** Расходы, которые остаются на следующий квартал. */
  leftAmd: number;
  /** Расходов больше, чем можно вычесть: налог равен наименьшему. */
  atFloor: boolean;
}

export function turnoverTax(salesAmd: number, costsAmd: number): TurnoverTax {
  const sales = Math.max(0, salesAmd);
  const costs = Math.max(0, costsAmd);
  const grossAmd = roundMoney((sales * TRADE_TAX.rate) / 100);
  const most = roundMoney(grossAmd - (sales * TRADE_TAX.floor) / 100);
  const wanted = roundMoney((costs * TRADE_TAX.cut) / 100);
  const atFloor = wanted > most;
  const cutAmd = atFloor ? most : wanted;
  return { grossAmd, cutAmd, taxAmd: roundMoney(grossAmd - cutAmd), leftAmd: atFloor ? roundMoney(costs - (most * 100) / TRADE_TAX.cut) : 0, atFloor };
}
