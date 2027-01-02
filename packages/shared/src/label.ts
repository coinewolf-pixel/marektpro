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

/** Этикетка на упаковку своего товара: места нужно больше, чем для ценника. */
export const PACK_LABEL_SIZES = ["58x60", "58x40", "80x60", "100x70"] as const;
/** Высота строчной буквы примерно половина кегля: 3,9 мм дают требуемые 2 мм, 1,6 мм дают 0,8 (ТР ТС 022/2011, 4.12). */
export const PACK_TEXT_MM = { big: 3.9, most: 2.8, least: 1.6 } as const;

export interface PackLabel {
  name: string;
  /** Крупные строки: сколько внутри, когда сделано, до какого дня годно. */
  facts: Array<{ label: string; text: string }>;
  /** Мелкие: состав, хранение, изготовитель. */
  notes: Array<{ label: string; text: string }>;
  price: string;
  barcode: string;
  /** Код, который кассир набирает вместо штрихкода. */
  code: string;
  copies: number;
}

/** Размер мелкого текста лежит в --s: его уменьшает страница печати, пока всё не поместится. */
export function buildPackLabelsHtml(label: PackLabel, size: string): string {
  const [width, height] = (PACK_LABEL_SIZES.includes(size as (typeof PACK_LABEL_SIZES)[number]) ? size : PACK_LABEL_SIZES[0]).split("x").map(Number) as [number, number];
  const rows = (list: PackLabel["facts"], tag: string) => list.filter((row) => row.text.trim()).map((row) => `<${tag}>${row.label ? `<i>${escapeHtml(row.label)}</i> ` : ""}${escapeHtml(row.text.trim())}</${tag}>`).join("");
  const foot =
    label.price || label.barcode || label.code
      ? `<footer>${label.barcode ? `<div><span style="width:${barcodeWidth(label.barcode, label.price ? width * 0.62 : width - 4)}">${barcodeSvg(label.barcode)}</span><small>${escapeHtml(label.barcode)}</small></div>` : label.code ? `<em>${escapeHtml(label.code)}</em>` : ""}${label.price ? `<strong>${escapeHtml(label.price)}</strong>` : ""}</footer>`
      : "";
  const section = `<section><b>${escapeHtml(label.name)}</b>${rows(label.facts, "p")}<article>${rows(label.notes, "q")}</article>${foot}</section>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:${width}mm ${height}mm;margin:0}
:root{--s:${PACK_TEXT_MM.most}mm}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Noto Sans Armenian","Noto Sans","Segoe UI",Arial,sans-serif;color:#000;background:#fff}
section{width:${width}mm;height:${height}mm;padding:1.5mm 2mm;display:flex;flex-direction:column;overflow:hidden;break-after:page}
section:last-child{break-after:auto}
b{font-size:${PACK_TEXT_MM.big + 0.3}mm;line-height:1.2;margin-bottom:.6mm}
p{font-size:${PACK_TEXT_MM.big}mm;line-height:1.22;font-weight:600}
i{font-style:normal;font-weight:400;font-size:.72em}
article{flex:1 1 auto;padding:.6mm 0;font-size:var(--s);line-height:1.25}
q{display:block;quotes:none;white-space:pre-line}
q i{font-size:1em;font-weight:700}
footer{flex:none;display:flex;align-items:center;justify-content:space-between;gap:2mm}
footer div{flex:none;text-align:center}
footer span{display:block;height:7mm}
svg{display:block;width:100%;height:100%}
small{display:block;font-size:2.2mm;line-height:1.1;letter-spacing:.2mm}
em{font-style:normal;font-size:3.2mm}
strong{margin-left:auto;font-size:5.2mm;line-height:1;white-space:nowrap}
</style></head><body>${section.repeat(Math.max(1, Math.min(500, Math.round(label.copies) || 1)))}</body></html>`;
}
