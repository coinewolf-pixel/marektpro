import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import { dataPath } from "./data-path";
import type { InvoiceDoc } from "./invoice-doc";

const A4: [number, number] = [595.28, 841.89];
const LEFT = 50;
const RIGHT = A4[0] - LEFT;
const LABEL = 150;
const INK = rgb(0.067, 0.094, 0.153);
const GRAY = rgb(0.294, 0.333, 0.388);
const RULE = rgb(0.82, 0.84, 0.87);
const BLUE = rgb(0.122, 0.42, 1);

let fonts: Promise<[Buffer, Buffer]> | null = null;
const loadFonts = () => (fonts ??= Promise.all([readFile(dataPath("fonts", "MarketProSans-Regular.ttf")), readFile(dataPath("fonts", "MarketProSans-Bold.ttf"))]));

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    const next = line ? `${line} ${rest}` : rest;
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    // слово длиннее строки режется, а не выезжает за край листа
    while (font.widthOfTextAtSize(rest, size) > width) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** Счёт на листе А4: его прикладывают к письму и скачивают из кабинета. */
export async function invoicePdf(doc: InvoiceDoc): Promise<Uint8Array> {
  const [regularFile, boldFile] = await loadFonts();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(doc.title);
  pdf.setAuthor("MarketPro");
  pdf.setLanguage(doc.locale);
  const regular = await pdf.embedFont(regularFile, { subset: true });
  const bold = await pdf.embedFont(boldFile, { subset: true });
  const known = new Set(regular.getCharacterSet());
  // знак, которого нет в шрифте (смайлик в названии магазина), не должен сломать весь счёт
  const clean = (text: string) => [...text].filter((ch) => known.has(ch.codePointAt(0)!)).join("");
  const page = pdf.addPage(A4);
  let y = A4[1] - 112;

  const text = (value: string, x: number, options: { size?: number; font?: PDFFont; color?: typeof INK; width?: number; gap?: number } = {}) => {
    const { size = 10.5, font = regular, color = INK, width = RIGHT - x, gap = 1.45 } = options;
    const lines = wrap(clean(value), font, size, width);
    lines.forEach((line, i) => page.drawText(line, { x, y: y - i * size * gap, size, font, color }));
    return lines.length * size * gap;
  };
  const atRight = (value: string, size: number, font: PDFFont, color = INK) => page.drawText(clean(value), { x: RIGHT - font.widthOfTextAtSize(clean(value), size), y, size, font, color });
  const rule = (color = RULE, thickness = 0.7) => page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, color, thickness });

  // тот же знак, что на сайте и в письме
  const top = A4[1] - 50;
  page.drawRectangle({ x: LEFT, y: top - 18, width: 30, height: 30, color: BLUE });
  page.drawText("MP", { x: LEFT + (30 - bold.widthOfTextAtSize("MP", 12)) / 2, y: top - 7.5, size: 12, font: bold, color: rgb(1, 1, 1) });
  page.drawText("MarketPro", { x: LEFT + 40, y: top - 9, size: 16, font: bold, color: INK });

  text(doc.title, LEFT, { size: 20, font: bold, width: 320 });
  const status = clean(doc.status);
  const statusWidth = bold.widthOfTextAtSize(status, 10) + 20;
  page.drawRectangle({ x: RIGHT - statusWidth, y: y - 6, width: statusWidth, height: 23, borderColor: doc.paid ? BLUE : INK, borderWidth: 1 });
  page.drawText(status, { x: RIGHT - statusWidth + 10, y: y + 2, size: 10, font: bold, color: doc.paid ? BLUE : INK });
  y -= 22;
  text(doc.date, LEFT, { color: GRAY });
  y -= 16;
  rule(INK, 1.4);

  for (const [title, rows] of [[doc.receiverTitle, doc.receiver], [doc.payerTitle, doc.payer]] as const) {
    y -= 30;
    text(title, LEFT, { font: bold, color: GRAY });
    y -= 20;
    for (const [label, value] of rows) {
      const height = Math.max(text(label, LEFT, { color: GRAY, width: LABEL - 12 }), text(value, LEFT + LABEL));
      y -= height + 4;
    }
  }

  y -= 26;
  text(doc.serviceTitle, LEFT, { color: GRAY });
  atRight(doc.amountTitle, 10.5, regular, GRAY);
  y -= 9;
  rule();
  y -= 20;
  atRight(doc.total, 10.5, regular);
  y -= text(doc.service, LEFT, { width: 340 });
  y -= text(doc.details, LEFT, { width: 340, color: GRAY });
  rule();
  y -= 26;
  text(doc.toPay, LEFT, { size: 14, font: bold });
  atRight(doc.total, 14, bold);

  if (doc.open) {
    const inside = LEFT + 16;
    const hint = `${doc.purposeHint} ${doc.validUntil}`.trim();
    const height = 66 + wrap(clean(hint), regular, 10, RIGHT - inside - 16).length * 14.5;
    y -= 30;
    page.drawRectangle({ x: LEFT, y: y - height, width: RIGHT - LEFT, height, borderColor: BLUE, borderWidth: 1.4 });
    y -= 20;
    text(doc.purposeTitle, inside, { color: GRAY });
    y -= 26;
    text(doc.billNo, inside, { size: 20, font: bold });
    y -= 20;
    text(hint, inside, { size: 10, width: RIGHT - inside - 16 });
    y -= height - 66 + 12;
  }
  if (doc.terms) {
    y -= 26;
    text(doc.terms, LEFT, { size: 9, color: GRAY });
  }

  y = 58;
  rule();
  y = 42;
  text(doc.footer, LEFT, { size: 9, color: GRAY });
  return pdf.save();
}
