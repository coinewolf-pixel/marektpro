import { emarkBarcode, parseEmark } from "@marketpro/shared";

export interface SeenCode {
  text: string;
  /** Квадратный код: Data Matrix или QR. */
  square: boolean;
}

/**
 * В кадре бывает сразу несколько кодов. Код маркировки важнее: в нём есть и штрихкод, и номер самой пачки.
 * Остальные квадратные коды на упаковке это реклама и ссылки, касса их пропускает.
 */
export function pickCode(seen: readonly SeenCode[]): string | null {
  for (const { text } of seen) {
    const mark = parseEmark(text);
    if (mark) return mark.code;
  }
  return seen.find(({ square }) => !square)?.text ?? null;
}

/** Обычный штрихкод той же упаковки, код маркировки которой уже считан. */
export function sameGoods(markText: string, barcode: string): boolean {
  const mark = parseEmark(markText);
  if (!mark || parseEmark(barcode)) return false;
  const digits = (text: string) => text.replace(/^0+/, "");
  return digits(emarkBarcode(mark.gtin)) === digits(barcode);
}
