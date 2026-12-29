import { inferIndustryFromCategory, isRetailIndustry, parseBooleanFlag } from "@marketpro/shared";
import { isOfficialAtgGoodsCode } from "./classifiers";
import { codelessRow, normalizeAtg, normalizeBarcode, readDelimited, readTable, type CodelessRow, type LineCodes } from "./product-import";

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
  "brand",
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
  brand: string;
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
  /** Строки, которым не хватает только кода ԱՏԳ. */
  needCode: CodelessRow[];
}

const HEADER_ALIASES: Record<string, string[]> = {
  barcode: ["barcode", "ean", "շտրիխկոդ", "штрихкод", "штрих-код"],
  nameHy: ["namehy", "name_hy", "անվանում", "անուն", "name", "названиеhy", "название(арм.)"],
  nameRu: ["nameru", "name_ru", "название", "наименование", "товар", "названиеru", "название(рус.)"],
  atgCode: ["atgcode", "atg", "adg", "adgcode", "ատգ", "ատգաա", "атг", "атгаа", "кодատգաա"],
  unit: ["unit", "միավոր", "ед", "ед.", "единица", "едизм"],
  categoryHy: ["categoryhy", "category_hy", "category", "կատեգորիա"],
  categoryRu: ["categoryru", "category_ru", "категория"],
  defaultQuickTile: ["defaultquicktile", "default_quick_tile", "quicktile", "isquicktile"],
  industry: ["industry", "ոլորտ", "сфера", "vertical"],
  brand: ["brand", "ֆիրմա", "ապրանքանիշ", "фирма", "марка", "бренд", "производитель"],
};

export function catalogTemplateCsv(): string {
  const example = [
    "",
    "Կաթ 1 լ",
    "Молоко 1 л",
    "0401",
    "հատ",
    "Կաթնամթերք",
    "Молочные продукты",
    "grocery",
    "false",
    "",
  ];
  return `\uFEFF${CATALOG_TEMPLATE_HEADER.join(",")}\n${example.join(",")}\n`;
}

function headerIndex(header: string[], field: keyof typeof HEADER_ALIASES): number {
  const aliases = HEADER_ALIASES[field]!;
  return header.findIndex((h) => aliases.includes(h));
}

function cell(cols: string[], index: number): string {
  return index >= 0 ? (cols[index] ?? "").trim() : "";
}

export function parseCatalogTable(table: string[][], codes: LineCodes = {}): CatalogImportParseResult {
  const errors: CatalogImportIssue[] = [];
  const rows: CatalogImportRow[] = [];
  const needCode: CodelessRow[] = [];
  if (table.length < 2) {
    return { rows, needCode, errors: [{ line: 1, field: "file", message: "empty_file" }] };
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
    brand: headerIndex(header, "brand"),
  };
  // код классификатора узнаём и по словам внутри заголовка: «Код ԱՏԳ ԱԱ», «ATG code»
  if (idx.atgCode < 0) idx.atgCode = header.findIndex((h) => /(атг|ատգ|atg|adg)/.test(h));
  // файл только на одном языке тоже подходит: название запишется в оба поля
  if (idx.nameHy < 0) idx.nameHy = idx.nameRu;
  if (idx.nameHy < 0) {
    errors.push({ line: 1, field: "header", message: "missing_required_columns" });
    return { rows, errors, needCode };
  }

  table.slice(1).forEach((cols, offset) => {
    const line = offset + 2;
    if (cols.every((c) => !c.trim())) return;
    const barcode = normalizeBarcode(cell(cols, idx.barcode));
    const nameHy = cell(cols, idx.nameHy) || cell(cols, idx.nameRu);
    const nameRu = cell(cols, idx.nameRu) || nameHy;
    const given = normalizeAtg(cell(cols, idx.atgCode));
    const atgCode = codes[line] ?? given;
    const unit = cell(cols, idx.unit) || "հատ";
    const categoryHy = cell(cols, idx.categoryHy) || "Նպարեղեն";
    const categoryRu = cell(cols, idx.categoryRu) || categoryHy;
    const industryRaw = cell(cols, idx.industry).toLowerCase().replace(/[\s-]+/g, "_");
    const industry = isRetailIndustry(industryRaw) ? industryRaw : inferIndustryFromCategory(categoryHy);
    const defaultQuickTile = parseBooleanFlag(cell(cols, idx.defaultQuickTile), !barcode);
    if (!nameHy) errors.push({ line, field: "nameHy", message: "required" });
    if (barcode && !/^[0-9A-Za-z\-]+$/.test(barcode)) errors.push({ line, field: "barcode", message: "invalid_barcode" });
    if (industryRaw && !isRetailIndustry(industryRaw)) errors.push({ line, field: "industry", message: "invalid_industry" });
    if (!unit) errors.push({ line, field: "unit", message: "required" });
    if (errors.some((e) => e.line === line)) return;
    if (!isOfficialAtgGoodsCode(atgCode)) {
      const row = codelessRow(line, nameHy, nameRu, given);
      needCode.push({ ...row, suggestions: row.suggestions.filter((s) => isOfficialAtgGoodsCode(s.code)) });
      errors.push({ line, field: "atgCode", message: atgCode ? "invalid_atg" : "required" });
      return;
    }
    rows.push({ barcode, nameHy, nameRu, atgCode, unit, categoryHy, categoryRu, industry, defaultQuickTile, brand: cell(cols, idx.brand), line });
  });
  return { rows, errors, needCode };
}

export function parseCatalogCsv(text: string): CatalogImportParseResult {
  return parseCatalogTable(readDelimited(text));
}

export function parseCatalogUpload(filename: string, buffer: Buffer, codes: LineCodes = {}): CatalogImportParseResult {
  return parseCatalogTable(readTable(filename, buffer), codes);
}
