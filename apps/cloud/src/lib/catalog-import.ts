import { inferIndustryFromCategory, isRetailIndustry, parseBooleanFlag } from "@marketpro/shared";
import { inflateRawSync } from "node:zlib";
import { isOfficialAtgGoodsCode } from "./classifiers";

export const CATALOG_TEMPLATE_HEADER = [
  "barcode",
  "nameHy",
  "nameRu",
  "atgCode",
  "unit",
  "categoryHy",
  "categoryRu",
  "industry",
  "defaultQuickTile",
] as const;

export interface CatalogImportRow {
  barcode: string;
  nameHy: string;
  nameRu: string;
  atgCode: string;
  unit: string;
  categoryHy: string;
  categoryRu: string;
  industry: string;
  defaultQuickTile: boolean;
  line: number;
}

export interface CatalogImportIssue {
  line: number;
  field: string;
  message: string;
}

export interface CatalogImportParseResult {
  rows: CatalogImportRow[];
  errors: CatalogImportIssue[];
}

const HEADER_ALIASES: Record<string, string[]> = {
  barcode: ["barcode", "շտրիխկոդ", "штрихкод"],
  nameHy: ["namehy", "name_hy", "անվանում", "name"],
  nameRu: ["nameru", "name_ru", "название"],
  atgCode: ["atgcode", "atg", "adg", "adgcode", "ատգ", "ատգաա", "атг"],
  unit: ["unit", "միավոր", "ед"],
  categoryHy: ["categoryhy", "category_hy", "category", "կատեգորիա"],
  categoryRu: ["categoryru", "category_ru", "категория"],
  defaultQuickTile: ["defaultquicktile", "default_quick_tile", "quicktile", "isquicktile"],
  industry: ["industry", "ոլորտ", "сфера", "vertical"],
};

export function catalogTemplateCsv(): string {
  const example = [
    "4850003000127",
    "Կաթ 1 լ",
    "Молоко 1 л",
    "0401",
    "հատ",
    "Կաթնամթերք",
    "Молочные продукты",
    "grocery",
    "false",
  ];
  return `\uFEFF${CATALOG_TEMPLATE_HEADER.join(",")}\n${example.join(",")}\n`;
}

export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i += 1;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if ((ch === "," || ch === ";" || ch === "\t") && !quoted) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function headerIndex(header: string[], field: keyof typeof HEADER_ALIASES): number {
  const aliases = HEADER_ALIASES[field]!;
  return header.findIndex((h) => aliases.includes(h));
}

function cell(cols: string[], index: number): string {
  return index >= 0 ? (cols[index] ?? "").trim() : "";
}

export function parseCatalogTable(table: string[][]): CatalogImportParseResult {
  const errors: CatalogImportIssue[] = [];
  const rows: CatalogImportRow[] = [];
  if (table.length < 2) {
    return { rows, errors: [{ line: 1, field: "file", message: "empty_file" }] };
  }
  const header = table[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, ""));
  const idx = {
    barcode: headerIndex(header, "barcode"),
    nameHy: headerIndex(header, "nameHy"),
    nameRu: headerIndex(header, "nameRu"),
    atgCode: headerIndex(header, "atgCode"),
    unit: headerIndex(header, "unit"),
    categoryHy: headerIndex(header, "categoryHy"),
    categoryRu: headerIndex(header, "categoryRu"),
    industry: headerIndex(header, "industry"),
    defaultQuickTile: headerIndex(header, "defaultQuickTile"),
  };
  if (idx.nameHy < 0 || idx.atgCode < 0) {
    errors.push({ line: 1, field: "header", message: "missing_required_columns" });
    return { rows, errors };
  }

  table.slice(1).forEach((cols, offset) => {
    const line = offset + 2;
    if (cols.every((c) => !c.trim())) return;
    const barcode = cell(cols, idx.barcode);
    const nameHy = cell(cols, idx.nameHy);
    const nameRu = cell(cols, idx.nameRu) || nameHy;
    const atgCode = cell(cols, idx.atgCode);
    const unit = cell(cols, idx.unit) || "հատ";
    const categoryHy = cell(cols, idx.categoryHy) || "Նպարեղեն";
    const categoryRu = cell(cols, idx.categoryRu) || categoryHy;
    const industryRaw = cell(cols, idx.industry).toLowerCase().replace(/[\s-]+/g, "_");
    const industry = isRetailIndustry(industryRaw) ? industryRaw : inferIndustryFromCategory(categoryHy);
    const defaultQuickTile = parseBooleanFlag(cell(cols, idx.defaultQuickTile), !barcode);
    if (!nameHy) errors.push({ line, field: "nameHy", message: "required" });
    if (!atgCode) errors.push({ line, field: "atgCode", message: "required" });
    else if (!isOfficialAtgGoodsCode(atgCode)) errors.push({ line, field: "atgCode", message: "invalid_atg" });
    if (barcode && !/^[0-9A-Za-z\-]+$/.test(barcode)) errors.push({ line, field: "barcode", message: "invalid_barcode" });
    if (industryRaw && !isRetailIndustry(industryRaw)) errors.push({ line, field: "industry", message: "invalid_industry" });
    if (!unit) errors.push({ line, field: "unit", message: "required" });
    if (errors.some((e) => e.line === line)) return;
    rows.push({ barcode, nameHy, nameRu, atgCode, unit, categoryHy, categoryRu, industry, defaultQuickTile, line });
  });
  return { rows, errors };
}

export function parseCatalogCsv(text: string): CatalogImportParseResult {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  return parseCatalogTable(lines.map(splitCsvLine));
}

function readZipEntries(buf: Buffer): Record<string, Buffer> {
  const entries: Record<string, Buffer> = {};
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString("utf8");
    const start = offset + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + compSize);
    entries[name] = method === 0 ? data : inflateRawSync(data);
    offset = start + compSize;
  }
  return entries;
}

function xmlText(xml: string): string[] {
  return [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => decodeXml(m[1] ?? ""));
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function columnIndex(cellRef: string): number {
  const letters = cellRef.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseCatalogXlsx(buffer: Buffer): CatalogImportParseResult {
  const zip = readZipEntries(buffer);
  const shared = zip["xl/sharedStrings.xml"] ? xmlText(zip["xl/sharedStrings.xml"].toString("utf8")) : [];
  const sheet = zip["xl/worksheets/sheet1.xml"]?.toString("utf8") ?? "";
  const table = [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((rowMatch) => {
    const cells: string[] = [];
    for (const cell of rowMatch[1]!.matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cell[1] ?? "";
      const inner = cell[2] ?? "";
      const ref = attrs.match(/r="([A-Z]+[0-9]+)"/i)?.[1] ?? "";
      const v = inner.match(/<v>([^<]*)<\/v>/)?.[1] ?? inner.match(/<t[^>]*>([^<]*)<\/t>/)?.[1] ?? "";
      const value = attrs.includes('t="s"') ? shared[Number(v)] ?? "" : decodeXml(v);
      const index = ref ? columnIndex(ref) : cells.length;
      cells[index] = value;
    }
    return cells.map((c) => c ?? "");
  });
  return parseCatalogTable(table);
}

export function parseCatalogUpload(filename: string, buffer: Buffer): CatalogImportParseResult {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xlsx")) return parseCatalogXlsx(buffer);
  return parseCatalogCsv(buffer.toString("utf8"));
}
