import { emarkBarcode, parseEmark, verifyGtin } from "@marketpro/shared";

export interface SeenCode {
  text: string;
  /** Квадратный код: Data Matrix или QR. */
  square: boolean;
}

/**
 * В кадре бывает сразу несколько кодов. Код маркировки важнее: в нём есть и штрихкод, и номер самой пачки.
 * Квадратный код без номера товара это реклама или ссылка, касса его пропускает.
 */
export function pickCode(seen: readonly SeenCode[]): string | null {
  for (const { text } of seen) {
    const mark = parseEmark(text);
    if (mark) return mark.code;
  }
  const plain = seen.find(({ square }) => !square)?.text;
  if (plain) return plain;
  for (const { text } of seen) {
    const barcode = goodsInside(text);
    if (barcode) return barcode;
  }
  return null;
}

/** Квадратный код с номером товара, но без номера экземпляра: лекарства, ссылки GS1 (…/01/04850…). Нам нужен сам штрихкод. */
function goodsInside(text: string): string | null {
  const gtin = /^(?:\][A-Za-z]\d)?\u001d?\(?01\)?(\d{14})/.exec(text)?.[1] ?? /^https?:\/\/\S*\/01\/(\d{14})(?:[/?#]|$)/i.exec(text)?.[1];
  return gtin && verifyGtin(gtin) ? emarkBarcode(gtin) : null;
}

/** Обычный штрихкод той же упаковки, код маркировки которой уже считан. */
export function sameGoods(markText: string, barcode: string): boolean {
  const mark = parseEmark(markText);
  if (!mark || parseEmark(barcode)) return false;
  const digits = (text: string) => text.replace(/^0+/, "");
  return digits(emarkBarcode(mark.gtin)) === digits(barcode);
}
