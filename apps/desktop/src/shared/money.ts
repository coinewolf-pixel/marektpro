export function roundAmd(amount: number): number {
  return Math.round(amount);
}

export function lineGrossAmd(qty: number, unitPriceAmd: number): number {
  return roundAmd(qty * unitPriceAmd);
}

export function lineDiscountAmd(qty: number, unitPriceAmd: number, discountPct: number): number {
  if (!discountPct || discountPct <= 0) return 0;
  return roundAmd((lineGrossAmd(qty, unitPriceAmd) * discountPct) / 100);
}

export function lineTotalAmd(qty: number, unitPriceAmd: number, discountPct: number): number {
  return Math.max(0, lineGrossAmd(qty, unitPriceAmd) - lineDiscountAmd(qty, unitPriceAmd, discountPct));
}

export function cartTotalAmd(lines: Array<{ lineTotalAmd: number }>): number {
  return lines.reduce((sum, line) => sum + line.lineTotalAmd, 0);
}
