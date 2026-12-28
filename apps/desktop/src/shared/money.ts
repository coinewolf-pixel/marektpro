import { lineMoney, roundMoney, sumMoney } from "@marketpro/shared";

export { roundMoney };

export function lineDiscountAmd(qty: number, unitPriceAmd: number, discountPct: number): number {
  return lineMoney(qty, unitPriceAmd, discountPct).discountAmd;
}

export function lineTotalAmd(qty: number, unitPriceAmd: number, discountPct: number): number {
  return lineMoney(qty, unitPriceAmd, discountPct).totalAmd;
}

export function cartTotalAmd(lines: Array<{ lineTotalAmd: number }>): number {
  return sumMoney(lines.map((line) => line.lineTotalAmd));
}
