import { computeEan13CheckDigit, verifyEan13CheckDigit } from "./barcode.js";

/** Штрихкод для печати на этикетке: ширины модулей, где true означает чёрный. */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const right = (d: number) => L[d]!.replace(/[01]/g, (b) => (b === "0" ? "1" : "0"));
const even = (d: number) => [...right(d)].reverse().join("");

const CODE128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 " +
  "221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 " +
  "231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 " +
  "314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 " +
  "114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

function ean13(code: string): string {
  const d = [...code].map(Number);
  const left = d.slice(1, 7).map((n, i) => (PARITY[d[0]!]![i] === "L" ? L[n]! : even(n))).join("");
  return `101${left}01010${d.slice(7).map(right).join("")}101`;
}

function ean8(code: string): string {
  const d = [...code].map(Number);
  return `101${d.slice(0, 4).map((n) => L[n]!).join("")}01010${d.slice(4).map(right).join("")}101`;
}

function code128(code: string): string {
  const values = [104, ...[...code].map((c) => c.charCodeAt(0) - 32)];
  const check = values.reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103;
  return [...values, check, 106]
    .map((v) => [...CODE128[v]!].map((w, i) => (i % 2 === 0 ? "1" : "0").repeat(Number(w))).join(""))
    .join("");
}

/** EAN-8: контрольная цифра считается так же, как у EAN-13 с нулями слева. */
function validEan8(code: string): boolean {
  return /^\d{8}$/.test(code) && computeEan13CheckDigit(`00000${code.slice(0, 7)}`) === code[7];
}

export function barcodeModules(barcode: string): string | null {
  const code = barcode.trim();
  if (/^\d{13}$/.test(code) && verifyEan13CheckDigit(code)) return ean13(code);
  if (/^\d{12}$/.test(code) && verifyEan13CheckDigit(`0${code}`)) return ean13(`0${code}`);
  if (validEan8(code)) return ean8(code);
  if (/^[\x20-\x7e]{1,40}$/.test(code)) return code128(code);
  return null;
}

const QUIET_MODULES = 10;

/** Ширина кода вместе с белыми полями, в модулях (самых тонких штрихах). */
export function barcodeWidthModules(barcode: string): number {
  const modules = barcodeModules(barcode);
  return modules ? modules.length + QUIET_MODULES * 2 : 0;
}

/** SVG без цифр под штрихами: текст печатается отдельно, чтобы не искажался при растяжении. */
export function barcodeSvg(barcode: string): string {
  const modules = barcodeModules(barcode);
  if (!modules) return "";
  let bars = "";
  for (const match of modules.matchAll(/1+/g)) bars += `M${match.index! + QUIET_MODULES} 0h${match[0].length}v1h-${match[0].length}z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${modules.length + QUIET_MODULES * 2} 1" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${bars}" fill="#000"/></svg>`;
}
