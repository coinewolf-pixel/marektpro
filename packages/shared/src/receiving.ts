import { matchProductByBarcode, parseWeightBarcode, type MultiBarcodeProduct } from "./barcode.js";
import { plainBarcode } from "./emark.js";

/** Строка приёмки. Без productId это код, которого ещё нет в базе: он ждёт карточку товара. */
export interface ReceiveLine {
  productId: string | null;
  /** Отсканированный код неизвестного товара (для весовой этикетки это номер PLU). */
  code: string;
  isPlu: boolean;
  qty: number;
  costPriceAmd: number | null;
  /** Годен до, ГГГГ-ММ-ДД. Пустая строка: поле открыто, дату ещё не вписали. */
  expiresOn?: string;
}

export const MAX_RECEIVE_QTY = 1_000_000;

export function roundQty(qty: number): number {
  return Math.round(qty * 1000) / 1000;
}

/** «2,5», «2.5», пробелы. null: это не количество. */
export function parseQty(text: string): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)/.exec(text);
  const qty = match ? roundQty(Number(match[1]!.replace(",", "."))) : 0;
  return qty > 0 && qty <= MAX_RECEIVE_QTY ? qty : null;
}

const sameLine = (a: ReceiveLine, b: ReceiveLine) =>
  a.productId || b.productId ? a.productId === b.productId : a.code === b.code && a.isPlu === b.isPlu;

/** Прибавляет строку к списку; последняя отсканированная всегда сверху. */
function addLine(lines: ReceiveLine[], line: ReceiveLine): ReceiveLine[] {
  const known = lines.find((row) => sameLine(row, line));
  const merged = known
    ? { ...known, qty: roundQty(known.qty + line.qty), costPriceAmd: known.costPriceAmd ?? line.costPriceAmd, ...(known.expiresOn || line.expiresOn ? { expiresOn: known.expiresOn || line.expiresOn } : {}) }
    : line;
  return [merged, ...lines.filter((row) => row !== known)];
}

export function receiveProduct(lines: ReceiveLine[], productId: string, qty = 1): ReceiveLine[] {
  return addLine(lines, { productId, code: "", isPlu: false, qty, costPriceAmd: null });
}

/** Скан: штука прибавляет 1, весовая этикетка прибавляет вес. */
export function receiveScan(lines: ReceiveLine[], scanned: string, products: readonly MultiBarcodeProduct[]): ReceiveLine[] {
  // на складе номер самой пачки не нужен: из кода маркировки берём штрихкод
  const code = plainBarcode(scanned);
  if (!code) return lines;
  const match = matchProductByBarcode(code, products);
  if (match) return receiveProduct(lines, match.product.id, match.qty);
  const weight = parseWeightBarcode(code);
  return addLine(lines, {
    productId: null,
    code: weight ? weight.pluCode : code,
    isPlu: Boolean(weight),
    qty: weight ? weight.weightKg : 1,
    costPriceAmd: null,
  });
}

/** После создания карточки неизвестный код становится товаром; удалённые товары из списка уходят. */
export function settleReceive(lines: ReceiveLine[], products: readonly MultiBarcodeProduct[]): ReceiveLine[] {
  const ids = new Set(products.map((p) => p.id));
  const plu = (value: string) => value.trim().replace(/^0+/, "") || "0";
  let changed = false;
  const next: ReceiveLine[] = [];
  for (const line of lines) {
    if (line.productId) {
      if (ids.has(line.productId)) next.push(line);
      else changed = true;
      continue;
    }
    const product = products.find((p) => (line.isPlu ? p.weightPlu && plu(p.weightPlu) === plu(line.code) : p.barcodes.includes(line.code)));
    if (!product) {
      next.push(line);
      continue;
    }
    changed = true;
    next.push({ ...line, productId: product.id, code: "", isPlu: false });
  }
  if (!changed) return lines;
  // одна строка на товар
  return next.reduceRight<ReceiveLine[]>((acc, line) => addLine(acc, line), []);
}
