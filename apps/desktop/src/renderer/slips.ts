import { formatAmdAmount, t, type Locale } from "@marketpro/shared";
import type { CheckoutResult, SlipTag } from "../shared/types";
import { dt } from "./i18n";
import { drawSlip } from "./slip-image";

const amount = (value: number) => `${formatAmdAmount(value)} ֏`;

/** Листок покупателю после фискального чека: товары, сколько получено и сдача. */
export async function printSlip(locale: Locale, { receipt, tenderedAmd, changeAmd }: CheckoutResult): Promise<void> {
  const image = await drawSlip([
    { left: `${t(locale, "slip.receipt")} ${receipt.hdmRseq ?? ""}`, size: 30, bold: true, center: true },
    ...receipt.items.flatMap((item) => [{ left: item.productName }, { left: `${item.qty} × ${amount(item.unitPriceAmd)}`, right: amount(item.lineTotalAmd) }]),
    { left: t(locale, "slip.total"), right: amount(receipt.totalAmd), size: 30, bold: true },
    ...(receipt.prepaidAmd > 0 ? [{ left: dt(locale, "co.advance"), right: amount(receipt.prepaidAmd) }] : []),
    ...(receipt.creditAmd > 0 ? [{ left: dt(locale, "cr.method"), right: amount(receipt.creditAmd) }] : []),
    ...(receipt.cashAmd > 0
      ? [
          { left: t(locale, "pos.cash"), right: amount(receipt.cashAmd) },
          { left: t(locale, "slip.tendered"), right: amount(tenderedAmd) },
          { left: t(locale, "slip.change"), right: amount(changeAmd) },
        ]
      : []),
  ]);
  await window.marketpro.printSlip(image);
}

/** Ценники: принтер этикеток печатает сам, для чекового их рисует экран. */
export async function printTags(items: Array<{ productId: string; copies: number }>): Promise<void> {
  const tags: SlipTag[] = await window.marketpro.printLabels(items);
  for (const { name, priceAmd, unit, adgCode, barcode, copies } of tags) {
    const image = await drawSlip([
      { left: name, size: 30, bold: true, center: true },
      { left: `${amount(priceAmd)} / ${unit}`, size: 44, bold: true, center: true },
      { left: `ԱՏԳ ԱԱ ${adgCode}`, size: 20, center: true },
    ]);
    await window.marketpro.printTagPage({ image, barcode, copies });
  }
}
