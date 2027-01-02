import { emarkBarcode, parseEmark } from "./emark.js";

export interface ParsedWeightBarcode {
  raw: string;
  prefix: string;
  /** 5-digit PLU / internal scale product code (digits 2..6). */
  pluCode: string;
  /** Weight in grams (digits 7..11). */
  weightGrams: number;
  /** Weight in kilograms (weightGrams / 1000). */
  weightKg: number;
}

/**
 * Verifies the standard EAN-13 check digit (13th digit).
 */
export function verifyEan13CheckDigit(barcode: string): boolean {
  if (!/^\d{13}$/.test(barcode)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = barcode.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  const actual = barcode.charCodeAt(12) - 48;
  return expected === actual;
}

/** Контрольная цифра GTIN любой длины (8, 12, 13, 14 знаков). */
export function verifyGtin(digits: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(digits)) return false;
  const full = digits.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i += 1) sum += (full.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === full.charCodeAt(13) - 48;
}

/**
 * Computes a valid EAN-13 check digit for a 12-digit payload (useful for label generation & tests).
 */
export function computeEan13CheckDigit(twelveDigits: string): string {
  if (!/^\d{12}$/.test(twelveDigits)) {
    throw new Error("Expected exactly 12 digits to compute EAN-13 check digit");
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = twelveDigits.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Parses standard retail EAN-13 weight-embedded barcodes with prefix 20–29.
 * Format: PP PPPPP WWWWW C
 * - PP    (2 digits): weight prefix 20..29
 * - PPPPP (5 digits): PLU / product code
 * - WWWWW (5 digits): weight in grams (00001..99999 -> 0.001..99.999 kg)
 * - C     (1 digit) : EAN-13 check digit
 *
 * Returns null if not a valid weight barcode.
 */
/** Американский UPC-A: одни сканеры и камеры дают 12 цифр, другие 13 с нулём впереди. */
const upcTwin = (code: string): string => (/^0\d{12}$/.test(code) ? code.slice(1) : /^\d{12}$/.test(code) ? `0${code}` : "");

export function parseWeightBarcode(barcode: string): ParsedWeightBarcode | null {
  const trimmed = barcode.trim();
  if (!/^2\d{12}$/.test(trimmed)) return null;
  if (!verifyEan13CheckDigit(trimmed)) return null;

  const prefix = trimmed.slice(0, 2);
  const pluCode = trimmed.slice(2, 7);
  const weightGrams = Number.parseInt(trimmed.slice(7, 12), 10);
  if (!Number.isFinite(weightGrams) || weightGrams <= 0) return null;

  return {
    raw: trimmed,
    prefix,
    pluCode,
    weightGrams,
    weightKg: weightGrams / 1000,
  };
}

/**
 * Внутренний штрихкод магазина для товара, у которого нет своего (хлеб, выпечка, весовой товар без этикетки).
 * Префикс 04 по правилам GS1 закреплён за внутренним использованием в магазине, поэтому совпасть
 * с кодом реального товара не может. Остальные 10 цифр случайные, последняя цифра контрольная.
 */
export const INTERNAL_BARCODE_PREFIX = "04";

export function generateInternalBarcode(randomTenDigits?: string): string {
  let digits = randomTenDigits ?? "";
  if (!/^\d{10}$/.test(digits)) {
    digits = "";
    const bytes = new Uint8Array(10);
    globalThis.crypto.getRandomValues(bytes);
    for (const byte of bytes) digits += String(byte % 10);
  }
  const twelve = `${INTERNAL_BARCODE_PREFIX}${digits}`;
  return twelve + computeEan13CheckDigit(twelve);
}

export function isInternalBarcode(barcode: string): boolean {
  const clean = barcode.trim();
  return clean.length === 13 && clean.startsWith(INTERNAL_BARCODE_PREFIX) && verifyEan13CheckDigit(clean);
}

/**
 * Barcodes eligible for anonymous Master Catalog crowd-enrichment.
 * Accepts EAN-8 / UPC / EAN-13 / GTIN-14 and other numeric codes of 6–14 digits.
 * Internal scale labels (EAN-13 prefixes 20–29) are excluded.
 */
export function isCrowdCatalogBarcode(barcode: string): boolean {
  const clean = barcode.trim();
  if (!/^\d{6,14}$/.test(clean)) return false;
  if (parseWeightBarcode(clean)) return false;
  if (isInternalBarcode(clean)) return false;
  if (clean.length === 13 && !verifyEan13CheckDigit(clean)) return false;
  return true;
}

export interface MultiBarcodeProduct {
  id: string;
  barcodes: string[];
  weightPlu?: string | null;
}

export interface BarcodeMatchResult<T extends MultiBarcodeProduct> {
  product: T;
  qty: number;
  isWeight: boolean;
  /** Считан код маркировки: он уходит на ՀԴՄ вместе с чеком. */
  mark?: string;
}

/**
 * Matches a scanned barcode against a catalog supporting multiple barcodes per product
 * as well as EAN-13 weight-embedded barcodes (prefixes 20–29).
 */
/** Под какими штрихкодами искать скан в базе: сам код, его пара UPC-A/EAN-13 и штрихкод из кода маркировки. Тот же порядок, что в matchProductByBarcode. */
export function barcodeSpellings(scanned: string): string[] {
  const mark = parseEmark(scanned);
  const codes = (mark ? [emarkBarcode(mark.gtin), mark.gtin] : [scanned]).map((code) => code.trim()).filter(Boolean);
  return [...new Set(codes.flatMap((code) => [code, upcTwin(code)]).filter(Boolean))];
}

export function matchProductByBarcode<T extends MultiBarcodeProduct>(
  scanned: string,
  products: readonly T[]
): BarcodeMatchResult<T> | null {
  const emark = parseEmark(scanned);
  if (emark) {
    const found = matchProductByBarcode(emarkBarcode(emark.gtin), products) ?? matchProductByBarcode(emark.gtin, products);
    return found && !found.isWeight ? { ...found, mark: emark.code } : null;
  }
  const clean = scanned.trim();
  if (!clean) return null;

  // 1. Exact match against any of a product's barcodes
  for (const product of products) {
    if (product.barcodes.includes(clean)) {
      return { product, qty: 1, isWeight: false };
    }
  }

  const twin = upcTwin(clean);
  const same = twin && products.find((product) => product.barcodes.includes(twin));
  if (same) return { product: same, qty: 1, isWeight: false };

  // 2. Weight barcode match by PLU
  const parsed = parseWeightBarcode(clean);
  if (parsed) {
    const normalizedPlu = parsed.pluCode.replace(/^0+/, "") || "0";
    for (const product of products) {
      if (!product.weightPlu) continue;
      const prodPlu = product.weightPlu.trim().replace(/^0+/, "") || "0";
      if (prodPlu === normalizedPlu) {
        return { product, qty: parsed.weightKg, isWeight: true };
      }
    }
  }

  return null;
}
