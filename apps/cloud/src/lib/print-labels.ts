import { LABEL_SIZES, buildLabelsHtml } from "@marketpro/shared";

const SIZE_KEY = "mp_label_size";

export function labelSize(): string {
  try {
    return window.localStorage.getItem(SIZE_KEY) || LABEL_SIZES[0];
  } catch {
    return LABEL_SIZES[0];
  }
}

export function rememberLabelSize(size: string): void {
  try {
    window.localStorage.setItem(SIZE_KEY, size);
  } catch {
    // размер просто не запомнится
  }
}

export interface LabelProduct {
  nameHy: string;
  nameRu: string;
  salePriceAmd: number;
  unit: string;
  barcodes: string[];
}

/** Открывает печать браузера: в ней выбирается любой принтер, установленный на этом устройстве. */
export function printLabels(items: Array<{ product: LabelProduct; copies: number }>, size = labelSize()): void {
  const html = buildLabelsHtml(
    items.map(({ product, copies }) => ({
      name: product.nameHy || product.nameRu,
      priceAmd: product.salePriceAmd,
      unit: product.unit,
      barcode: product.barcodes[0] ?? "",
      copies,
    })),
    size
  );
  printHtml(html);
}

/** Страница печатается из невидимой рамки: экран, на котором работает человек, не меняется. */
export function printHtml(html: string): void {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.onload = () => {
    const view = frame.contentWindow;
    if (!view) return;
    view.onafterprint = () => frame.remove();
    view.focus();
    view.print();
  };
  frame.srcdoc = html;
  document.body.append(frame);
}
