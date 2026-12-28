import { barcodeSvg, barcodeWidthModules } from "./barcode-svg.js";
import { formatAmdAmount } from "./cash-tender.js";

/** Размеры рулонных этикеток, мм. */
export const LABEL_SIZES = ["58x40", "58x30", "40x30", "30x20"] as const;
export type LabelSize = (typeof LABEL_SIZES)[number];

export interface LabelItem {
  name: string;
  priceAmd: number;
  unit: string;
  barcode: string;
  copies: number;
}

export function labelDimensions(size: string): { width: number; height: number } {
  const [width, height] = (LABEL_SIZES.includes(size as LabelSize) ? size : LABEL_SIZES[0]).split("x").map(Number);
  return { width: width!, height: height! };
}

/** Точка принтера этикеток при обычных 203 dpi. */
const PRINTER_DOT_MM = 0.125;

/** Каждый штрих занимает целое число точек принтера: иначе на маленькой этикетке код не читается. */
function barcodeWidth(barcode: string, availableMm: number): string {
  const moduleMm = barcodeWidthModules(barcode) * PRINTER_DOT_MM;
  const dots = Math.floor(availableMm / moduleMm);
  return dots >= 1 ? `${(moduleMm * dots).toFixed(3)}mm` : "100%";
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Этикетки одной страницей на каждую: печатает драйвер Windows, поэтому подходит любой принтер этикеток
 * (Xprinter, TSC, Zebra…), а армянский текст всегда читается.
 */
export function buildLabelsHtml(items: LabelItem[], size: string): string {
  const { width, height } = labelDimensions(size);
  const base = Math.min(width / 58, height / 40);
  const mm = (n: number) => `${(n * base).toFixed(2)}mm`;
  const labels = items
    .flatMap((item) => Array.from({ length: Math.max(1, Math.min(500, Math.round(item.copies))) }, () => item))
    .map(
      (item) =>
        `<section><b>${escapeHtml(item.name)}</b><p>${formatAmdAmount(item.priceAmd)} ֏<i> / ${escapeHtml(item.unit)}</i></p>` +
        (item.barcode ? `<div style="width:${barcodeWidth(item.barcode, width - 1)}">${barcodeSvg(item.barcode)}</div><small>${escapeHtml(item.barcode)}</small>` : "") +
        `</section>`
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:${width}mm ${height}mm;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Segoe UI","Noto Sans Armenian","Noto Sans",Arial,sans-serif;color:#000;background:#fff}
section{width:${width}mm;height:${height}mm;padding:${mm(2)} 0.5mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;text-align:center;break-after:page}
section:last-child{break-after:auto}
b{padding:0 ${mm(1.5)};font-size:${mm(3.9)};line-height:1.25;max-height:${mm(9.8)};overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
p{font-size:${mm(8)};line-height:1;font-weight:800}
i{font-size:${mm(3.6)};font-style:normal;font-weight:400}
div{height:${mm(12)};flex:none}
svg{display:block;width:100%;height:100%}
small{font-size:${mm(3.2)};line-height:1;letter-spacing:${mm(0.3)}}
</style></head><body>${labels}</body></html>`;
}
