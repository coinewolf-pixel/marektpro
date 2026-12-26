export interface QuickTileProduct {
  isQuickTile?: boolean;
  isActive?: boolean;
}

/** POS bottom grid shows only products the store pinned as quick tiles. */
export function filterQuickTileProducts<T extends QuickTileProduct>(products: T[]): T[] {
  return products.filter((product) => product.isQuickTile === true && product.isActive !== false);
}

/** Barcode-less items (bread, greens, bags, loose produce) are suggested as POS quick tiles. */
export function suggestQuickTile(barcodes: Array<string | null | undefined> | undefined | null): boolean {
  if (!barcodes) return true;
  return barcodes.map((code) => String(code ?? "").trim()).filter(Boolean).length === 0;
}

export function parseBooleanFlag(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!raw) return fallback;
  if (["1", "true", "yes", "y", "այո", "да"].includes(raw)) return true;
  if (["0", "false", "no", "n", "ոչ", "нет"].includes(raw)) return false;
  return fallback;
}
