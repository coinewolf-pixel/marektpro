import { LABEL_SIZES, PACK_LABEL_SIZES, PACK_TEXT_MM, buildLabelsHtml, buildPackLabelsHtml, type PackLabel } from "@marketpro/shared";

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

const PACK_SIZE_KEY = "mp_pack_label_size";

export function packLabelSize(): string {
  try {
    return window.localStorage.getItem(PACK_SIZE_KEY) || PACK_LABEL_SIZES[0];
  } catch {
    return PACK_LABEL_SIZES[0];
  }
}

/** Мелкий текст уменьшается, пока всё не поместится. false: даже самым мелким разрешённым не помещается. */
function fitPackLabel(page: Document): boolean {
  const section = page.querySelector("section");
  if (!section) return false;
  for (let size = PACK_TEXT_MM.most; size >= PACK_TEXT_MM.least - 0.001; size -= 0.1) {
    page.documentElement.style.setProperty("--s", `${size.toFixed(2)}mm`);
    if (section.scrollHeight <= section.clientHeight + 1 && section.scrollWidth <= section.clientWidth + 1) return true;
  }
  return false;
}

/** Печатает этикетки на упаковку. false: текст не поместился, ничего не напечатано. */
export function printPackLabels(label: PackLabel, size: string): Promise<boolean> {
  try {
    window.localStorage.setItem(PACK_SIZE_KEY, size);
  } catch {
    // размер просто не запомнится
  }
  return new Promise((done) => printHtml(buildPackLabelsHtml(label, size), (page) => {
    const fits = fitPackLabel(page);
    done(fits);
    return fits;
  }));
}

/** Страница печатается из невидимой рамки: экран, на котором работает человек, не меняется. `ready` может отменить печать. */
export function printHtml(html: string, ready: (page: Document) => boolean = () => true): void {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  frame.onload = () => {
    const view = frame.contentWindow;
    if (!view) return;
    if (!ready(view.document)) {
      frame.remove();
      return;
    }
    view.onafterprint = () => frame.remove();
    view.focus();
    view.print();
  };
  frame.srcdoc = html;
  document.body.append(frame);
}
