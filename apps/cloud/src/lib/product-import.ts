import { unzipSync, strFromU8 } from "fflate";
import { isOfficialClassifierCode, suggestForName } from "./classifiers";
import { inArmenian, lookupOpenCatalog } from "./open-catalog";

export interface ImportRow {
  /** Пусто, если в файле нет колонки артикула. */
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  price: number;
  barcode?: string;
  unit?: string;
  qty?: number;
  costPrice?: number | null;
  wholesalePrice?: number | null;
  wholesaleFrom?: number | null;
  brand?: string;
}

/** Что база и каталоги знают о штрихкоде. */
export interface KnownGoods {
  nameHy: string;
  nameRu: string;
  brand: string;
  atgCode: string;
}

const openGoods = (barcode: string): KnownGoods | null => {
  const open = lookupOpenCatalog(barcode);
  return open && { nameHy: inArmenian(open.name, open.brand), nameRu: open.name, brand: open.brand, atgCode: open.atgCode };
};

export interface ImportRowError {
  /** Номер строки в файле (как в Excel: заголовок = 1). */
  line: number;
  /** Название не указано, но есть штрихкод: его не знает ни одна база. */
  barcode?: string;
  reason: "name_required" | "classifier_invalid" | "price_invalid" | "qty_invalid";
  /** Для строк без верного кода: что это за товар и какие коды ему подходят. */
  codeless?: CodelessRow;
}

/** Строка файла, которой не хватает только кода ԱՏԳ: человек выбирает его на экране, править файл не нужно. */
export interface CodelessRow {
  line: number;
  nameHy: string;
  nameRu: string;
  /** Что стояло в файле (пусто или неверный код). */
  given: string;
  suggestions: Array<{ code: string; nameHy: string; nameRu: string }>;
}

/** Выбранные на экране коды: номер строки файла → код. */
export type LineCodes = Record<number, string>;

export function codelessRow(line: number, nameHy: string, nameRu: string, given: string): CodelessRow {
  return { line, nameHy, nameRu, given, suggestions: suggestForName(nameHy, nameRu).map(({ code, nameHy: hy, nameRu: ru }) => ({ code, nameHy: hy, nameRu: ru })) };
}

/** Коды из формы: только номера строк и непустые значения, остальное отбрасывается. */
export function readLineCodes(raw: unknown): LineCodes {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(data).filter(([line, code]) => /^\d+$/.test(line) && typeof code === "string" && code.trim()).map(([line, code]) => [Number(line), String(code).trim()]));
  } catch {
    return {};
  }
}

export interface ParsedImport {
  rows: ImportRow[];
  errors: ImportRowError[];
}

type Table = string[][];

const ALIASES: Record<string, string[]> = {
  sku: ["sku", "артикул", "код", "код товара", "կոդ", "article"],
  name: ["name", "наименование", "название", "товар", "անվանում", "namehy", "name_hy", "название hy"],
  nameRu: ["nameru", "name_ru", "название ru", "наименование ru"],
  adg: ["adg", "adgcode", "atg", "atgcode", "атг", "атг аа", "ատգ", "ատգ աա", "classifier", "классификатор"],
  price: ["price", "saleprice", "цена", "цена продажи", "розничная цена", "գին"],
  cost: ["cost", "costprice", "себестоимость", "закупка", "закупочная цена", "ինքնարժեք"],
  wholesale: ["wholesale", "wholesaleprice", "опт", "оптовая цена", "цена опт", "մեծածախ", "մեծածախ գին"],
  wholesaleFrom: ["wholesalefrom", "опт от", "от скольких", "мин опт", "մեծածախ՝ սկսած", "մեծածախ սկսած"],
  barcode: ["barcode", "ean", "штрихкод", "штрих-код", "շտրիխկոդ"],
  unit: ["unit", "ед", "ед.", "ед изм", "единица", "միավոր"],
  brand: ["brand", "фирма", "марка", "бренд", "производитель", "ֆիրմա", "ապրանքանիշ"],
  qty: ["qty", "stock", "quantity", "остаток", "количество", "кол-во", "кол", "քանակ"],
};

function normalizeHeader(value: string): string {
  return value.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Читает CSV/TSV: разделитель , ; или табуляция определяется по первой строке, если он не задан; кавычки и переносы внутри кавычек поддерживаются. */
export function readDelimited(text: string, given?: string): Table {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const counts = { ";": 0, "\t": 0, ",": 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch as keyof typeof counts]++;
  const delimiter = given ?? ((Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0]![0]
    : ",") as string);
  const table: Table = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell.trim());
      table.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    table.push(row);
  }
  return table;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function textOf(xml: string): string {
  return [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1] ?? "")).join("");
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Читает первый лист .xlsx; колонки определяются по адресу ячейки (пустые ячейки не сдвигают столбцы). */
export function readXlsx(buffer: Buffer): Table {
  const files = unzipSync(new Uint8Array(buffer));
  const get = (name: string) => (files[name] ? strFromU8(files[name]!) : "");
  const shared = [...get("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1] ?? ""));
  let sheetName = "xl/worksheets/sheet1.xml";
  if (!files[sheetName]) sheetName = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0] ?? "";
  const sheet = get(sheetName);
  const table: Table = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowXml = rowMatch[1] ?? "";
    const rowNumber = Number(/\br="(\d+)"/.exec(rowMatch[0])?.[1] ?? table.length + 1);
    const cells: string[] = [];
    let auto = 0;
    for (const cellMatch of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? "";
      const inner = cellMatch[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : auto;
      auto = col + 1;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      let value = "";
      if (type === "inlineStr") value = textOf(inner);
      else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
        value = type === "s" ? (shared[Number(v)] ?? "") : decodeXml(v);
      }
      cells[col] = value.trim();
    }
    while (table.length < rowNumber - 1) table.push([]);
    table[rowNumber - 1] = Array.from(cells, (c) => c ?? "");
  }
  return table;
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const cleaned = value.replace(/\s|\u00a0/g, "").replace(/(amd|դր\.?|драм|руб|₽|֏)$/i, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

/** Excel любит превращать код `0401` в число 401 и штрихкод в 4.85E+12: возвращаем 4-значный код, если это возможно. */
export function normalizeAtg(value: string): string {
  const v = value.trim().replace(/\.0+$/, "");
  if (/^\d{1,3}$/.test(v)) return v.padStart(4, "0");
  return v;
}

export function normalizeBarcode(value: string | undefined): string {
  const v = (value ?? "").trim();
  if (!v) return "";
  if (/^\d+(\.0+)?$/.test(v)) return v.replace(/\.0+$/, "");
  const sci = /^(\d+(?:\.\d+)?)e\+?(\d+)$/i.exec(v);
  if (sci) return BigInt(Math.round(Number(v))).toString();
  return v;
}

function columns(table: Table) {
  const headerIndex = table.findIndex((row) => row.some((c) => c.trim() !== ""));
  if (headerIndex < 0) return null;
  const header = table[headerIndex]!.map(normalizeHeader);
  const find = (key: string) => {
    const exact = header.findIndex((h) => ALIASES[key]!.includes(h));
    // «Код ԱՏԳ ԱԱ», «ATG code» и т.п.: колонка классификатора находится по ключевому слову
    if (exact < 0 && key === "adg") return header.findIndex((h) => /(атг|ատգ|atg|adg|ադգտ)/i.test(h));
    return exact;
  };
  const col = {
    sku: find("sku"),
    name: find("name"),
    nameRu: find("nameRu"),
    adg: find("adg"),
    price: find("price"),
    cost: find("cost"),
    wholesale: find("wholesale"),
    wholesaleFrom: find("wholesaleFrom"),
    barcode: find("barcode"),
    unit: find("unit"),
    qty: find("qty"),
    brand: find("brand"),
  };
  return { headerIndex, col };
}

/** Штрихкоды файла. nameless: только из строк, в которых нет названия, о них нужно спросить. */
export function fileBarcodes(fileName: string, buffer: Buffer, nameless = false): string[] {
  const table = readTable(fileName, buffer);
  const found = columns(table);
  if (!found || found.col.barcode < 0) return [];
  const { headerIndex, col } = found;
  const cell = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");
  return [...new Set(table.slice(headerIndex + 1).flatMap((row) => (nameless && (cell(row, col.name) || cell(row, col.nameRu)) ? [] : [normalizeBarcode(cell(row, col.barcode))])))].filter(Boolean);
}

export function mapTable(table: Table, codes: LineCodes = {}, knownGoods: (barcode: string) => KnownGoods | null = openGoods): ParsedImport {
  const found = columns(table);
  if (!found) return { rows: [], errors: [] };
  const { headerIndex, col } = found;
  const rows: ImportRow[] = [];
  const errors: ImportRowError[] = [];
  for (let r = headerIndex + 1; r < table.length; r++) {
    const cells = table[r] ?? [];
    if (cells.every((c) => !c || c.trim() === "")) continue;
    const line = r + 1;
    const pick = (i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");
    const barcode = normalizeBarcode(pick(col.barcode));
    // чего нет в файле (названия, фирмы, кода), берём по штрихкоду из базы
    const open = barcode ? knownGoods(barcode) : null;
    const named = pick(col.name) || pick(col.nameRu);
    const nameHy = named || open?.nameHy || "";
    const nameRu = pick(col.nameRu) || named || open?.nameRu || "";
    const given = normalizeAtg(pick(col.adg)) || open?.atgCode || "";
    const adgCode = codes[line] ?? given;
    const price = toNumber(pick(col.price));
    const qty = col.qty >= 0 ? toNumber(pick(col.qty)) : null;
    const cost = col.cost >= 0 ? toNumber(pick(col.cost)) : null;
    const wholesale = col.wholesale >= 0 ? toNumber(pick(col.wholesale)) : null;
    const wholesaleFrom = col.wholesaleFrom >= 0 ? toNumber(pick(col.wholesaleFrom)) : null;
    if (!nameHy) {
      errors.push({ line, reason: "name_required", ...(barcode ? { barcode } : {}) });
      continue;
    }
    if (price === null || Number.isNaN(price) || price < 0 || (wholesale !== null && !(wholesale >= 0))) {
      errors.push({ line, reason: "price_invalid" });
      continue;
    }
    if ((wholesaleFrom !== null && !(wholesaleFrom >= 0)) || (qty !== null && (Number.isNaN(qty) || qty < 0)) || (cost !== null && (Number.isNaN(cost) || cost < 0))) {
      errors.push({ line, reason: "qty_invalid" });
      continue;
    }
    if (!isOfficialClassifierCode(adgCode)) {
      errors.push({ line, reason: "classifier_invalid", codeless: codelessRow(line, nameHy, nameRu, given) });
      continue;
    }
    rows.push({
      sku: pick(col.sku),
      nameHy,
      nameRu,
      adgCode,
      price,
      barcode: barcode || undefined,
      unit: pick(col.unit) || undefined,
      qty: qty ?? undefined,
      costPrice: cost,
      wholesalePrice: wholesale,
      wholesaleFrom,
      brand: pick(col.brand) || open?.brand || undefined,
    });
  }
  return { rows, errors };
}

export function readTable(fileName: string, buffer: Buffer): Table {
  return fileName.toLowerCase().endsWith(".xlsx") ? readXlsx(buffer) : readDelimited(buffer.toString("utf8"));
}

export function parseProductFile(fileName: string, buffer: Buffer, codes: LineCodes = {}, knownGoods?: (barcode: string) => KnownGoods | null): ParsedImport {
  return mapTable(readTable(fileName, buffer), codes, knownGoods);
}

/**
 * Ответ на файл с ошибками. Если не хватает только кодов ԱՏԳ, их список уходит на экран выбора;
 * другие ошибки (цена, название) сначала исправляют в файле.
 */
export function importProblems(errors: ImportRowError[]) {
  const others = errors.filter((e) => e.reason !== "classifier_invalid");
  return {
    errors: (others.length > 0 ? others : errors).slice(0, 50).map(({ line, reason }) => ({ line, reason })),
    errorCount: others.length > 0 ? others.length : errors.length,
    needCode: others.length > 0 ? [] : errors.flatMap((e) => (e.codeless ? [e.codeless] : [])),
  };
}

export function productTemplateCsv(): string {
  const header = ["Անվանում", "Название RU", "ԱՏԳ ԱԱ", "Цена", "Штрихкод", "Количество", "Единица", "Себестоимость"];
  return `\uFEFF${header.join(";")}\n${["Կաթ 1 լ", "Молоко 1 л", "0401", "620", "", "10", "հատ", "480"].join(";")}\n`;
}
