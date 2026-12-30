import { strToU8, zipSync } from "fflate";

/** Лист Excel: заголовки, строки и итог. Числа остаются числами, поэтому бухгалтер может считать дальше. */
export interface Sheet {
  name: string;
  /** Строки над таблицей: магазин, период. */
  title: string[];
  columns: Array<{ label: string; kind: CellKind; width?: number }>;
  rows: Array<Array<string | number | null>>;
  total?: Array<string | number | null>;
}

export type CellKind = "text" | "money" | "qty" | "int" | "percent";

/** Номера форматов Excel: целое, две и три цифры после запятой, процент. Общий «#,##0.##» рисовал бы у целых лишнюю точку. */
const FORMATS = [0, 3, 4, 164, 10];
const BOLD = FORMATS.length;
const TITLE = BOLD * 2;
const HEAD = TITLE + 1;
const HEAD_NUM = HEAD + 1;

function styleOf(kind: CellKind, value: string | number | null): number {
  if (kind === "text" || typeof value !== "number") return 0;
  if (kind === "percent") return 4;
  return Number.isInteger(value) ? 1 : kind === "qty" ? 3 : 2;
}

const esc = (value: string) =>
  value
    // управляющие знаки запрещены в XML: с ними Excel не откроет файл
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function cell(ref: string, value: string | number | null, style: number): string {
  if (value === null || value === "") return `<c r="${ref}" s="${style}"/>`;
  if (typeof value === "number") return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

function sheetXml(sheet: Sheet): string {
  const out: string[] = [];
  let row = 0;
  const line = (cells: string) => out.push(`<row r="${++row}">${cells}</row>`);
  for (const text of sheet.title) line(cell(`A${row + 1}`, text, TITLE));
  line(sheet.columns.map((c, i) => cell(`${columnName(i)}${row + 1}`, c.label, c.kind === "text" ? HEAD : HEAD_NUM)).join(""));
  const head = row;
  for (const values of sheet.rows) line(sheet.columns.map((c, i) => cell(`${columnName(i)}${row + 1}`, values[i] ?? null, styleOf(c.kind, values[i] ?? null))).join(""));
  const last = row;
  if (sheet.total) line(sheet.columns.map((c, i) => cell(`${columnName(i)}${row + 1}`, sheet.total![i] ?? null, BOLD + styleOf(c.kind, sheet.total![i] ?? null))).join(""));
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? (c.kind === "text" ? 18 : 14)}" customWidth="1"/>`).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${cols}</cols><sheetData>${out.join("")}</sheetData>` +
    `<autoFilter ref="A${head}:${columnName(sheet.columns.length - 1)}${Math.max(head, last)}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="${sheet.columns.length > 5 ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`
  );
}

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.000"/></numFmts>` +
  `<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="13"/><name val="Calibri"/></font></fonts>` +
  `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F7"/></patternFill></fill></fills>` +
  `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="13">` +
  [0, 1]
    .flatMap((font) => FORMATS.map((format) => `<xf numFmtId="${format}" fontId="${font}" applyNumberFormat="1" applyFont="1"/>`))
    .join("") +
  `<xf fontId="2" applyFont="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>` +
  `<xf fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" wrapText="1" vertical="center"/></xf>` +
  `</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Excel не принимает в имени листа \ / ? * [ ] : и больше 31 знака. */
function sheetNames(sheets: Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((sheet, i) => {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || `${i + 1}`;
    if (used.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${i + 1}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export function writeXlsx(sheets: Sheet[]): Uint8Array {
  const names = sheetNames(sheets);
  const each = (make: (n: number, i: number) => string) => sheets.map((_, i) => make(i + 1, i)).join("");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        each((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`) +
        `</Types>`
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
        each((n, i) => `<sheet name="${esc(names[i]!)}" sheetId="${n}" r:id="rId${n}"/>`) +
        `</sheets></workbook>`
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        each((n) => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`) +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
    "xl/styles.xml": strToU8(STYLES),
  };
  sheets.forEach((sheet, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet))));
  return zipSync(files, { level: 6 });
}
