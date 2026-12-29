import { verifyGtin } from "./barcode.js";

/**
 * Код маркировки E-Mark: квадратный Data Matrix на упаковке. У каждой пачки и бутылки он свой,
 * при продаже касса передаёт его на ՀԴՄ (поле eMarks), и товар выходит из оборота.
 *
 * Встречаются два вида:
 *  - общий, по GS1: 01 + GTIN (14 цифр) + 21 + номер экземпляра + GS + 91/92/93 + код проверки;
 *  - пачка сигарет, 29 знаков без разделителей: GTIN (14) + номер (7) + цена (4) + код проверки (4).
 */
export interface EmarkCode {
  /** Ровно то, что уходит на ՀԴՄ. Разделитель GS остаётся знаком 29: JSON сам запишет его как \u001d. */
  code: string;
  gtin: string;
}

export const GS = "\u001d";

/** Руководство ՀԴՄ v0.7.3, §4.5.4: от 29 до 110 знаков, только печатные ASCII без пробела и GS. */
const MIN_LENGTH = 29;
const MAX_LENGTH = 110;
const ALLOWED = /^[\u001d\u0021-\u007e]+$/;

/** Разделитель, который сканер или программа записали словами, возвращаем как знак. */
function normalize(raw: string): string {
  let text = raw.trim().replace(/\\u001d|\\x1d|<GS>|\{GS\}|\[GS\]|␝/gi, GS).replace(/\u00e8/g, GS);
  // признак вида кода, который дописывают некоторые сканеры: ]d2, ]Q3, ]C1
  text = text.replace(/^\][A-Za-z]\d/, "").replace(/^\u001d+|\u001d+$/g, "");
  // «для чтения человеком»: (01)…(21)…(93)…
  const human = /^\(01\)(\d{14})\(21\)(.+)$/.exec(text);
  return human ? `01${human[1]}21${human[2]!.replace(/\((9[1-3]|8005)\)/g, `${GS}$1`)}` : text;
}

export function parseEmark(raw: string): EmarkCode | null {
  const code = normalize(raw);
  if (code.length < MIN_LENGTH || code.length > MAX_LENGTH || !ALLOWED.test(code)) return null;
  const common = /^01(\d{14})21/.exec(code)?.[1];
  if (common && verifyGtin(common)) return { code, gtin: common };
  const pack = code.length === MIN_LENGTH && !code.includes(GS) ? /^(\d{14})/.exec(code)?.[1] : undefined;
  return pack && verifyGtin(pack) ? { code, gtin: pack } : null;
}

/** Штрихкод, который напечатан на той же упаковке: GTIN без дописанных спереди нулей. */
export function emarkBarcode(gtin: string): string {
  const digits = gtin.replace(/^0+/, "");
  return digits.length <= 8 ? digits.padStart(8, "0") : digits.length <= 12 ? digits.padStart(12, "0") : digits;
}

/** Скан для карточки товара: из кода маркировки берём штрихкод, остальное отдаём как есть. */
export function plainBarcode(scanned: string): string {
  const mark = parseEmark(scanned);
  return mark ? emarkBarcode(mark.gtin) : scanned.trim();
}

/** Конец номера экземпляра: по нему кассир отличает одну пачку от другой. */
export function emarkTail(code: string): string {
  const serial = code.startsWith("01") && code.slice(16, 18) === "21" ? code.slice(18).split(GS)[0]! : code.slice(14, 21);
  return serial.slice(-6);
}

/** Табак маркируют с 15.03.2023 без исключений: пачка без кода означает, что его забыли считать (e-mark.am/hy/products/tobacco). */
const ALWAYS_MARKED = new Set(["2402", "2404"]);

/** Строку чека продают поштучно с кодами: табак всегда, остальные товары после первого скана их кода. */
export function needsEmark(line: { adgCode: string; marked?: boolean }): boolean {
  return Boolean(line.marked) || ALWAYS_MARKED.has(line.adgCode.trim());
}

export interface MarkedLine {
  productId: string;
  qty: number;
  marks?: string[];
}

/** Сколько единиц строки остались без кода. */
export function missingMarks(line: { qty: number; marks?: string[] }): number {
  return Math.max(0, Math.ceil(line.qty) - (line.marks?.length ?? 0));
}

/**
 * Куда положить считанный код. Товар уже в чеке, но его код ещё не считан (сначала прочитали обычный штрихкод):
 * код относится к той же пачке, количество не растёт. Иначе это новая пачка.
 */
export function placeMark<T extends MarkedLine>(lines: readonly T[], productId: string, code: string): { index: number; grow: boolean } | "duplicate" | "new" {
  if (lines.some((line) => line.marks?.includes(code))) return "duplicate";
  const own = lines.map((line, index) => ({ line, index })).filter((row) => row.line.productId === productId);
  const waiting = own.find((row) => missingMarks(row.line) > 0);
  if (waiting) return { index: waiting.index, grow: false };
  return own[0] ? { index: own[0].index, grow: true } : "new";
}

/** Количество уменьшили: лишние коды уходят, последними считанные первыми. */
export function trimMarks(marks: string[] | undefined, qty: number): string[] | undefined {
  if (!marks?.length) return undefined;
  const kept = marks.slice(0, Math.max(0, Math.ceil(qty)));
  return kept.length > 0 ? kept : undefined;
}
