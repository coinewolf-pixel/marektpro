import { inflateRawSync } from "node:zlib";

export interface ImportRow {
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  price: number;
  barcode?: string;
  unit?: string;
  qty?: number;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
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

export function parseCsv(text: string): ImportRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h));
  const skuI = idx(["sku", "артикул", "կոդ"]);
  const hyI = idx(["namehy", "name_hy", "անվանում", "name"]);
  const ruI = idx(["nameru", "name_ru", "название"]);
  const adgI = idx(["adg", "adgcode", "атг", "ատգ"]);
  const priceI = idx(["price", "saleprice", "գին", "цена"]);
  const barcodeI = idx(["barcode", "շտրիխկոդ", "штрихкод"]);
  const unitI = idx(["unit", "միավոր", "ед"]);
  const qtyI = idx(["qty", "stock", "քանակ", "кол"]);

  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line);
    return {
      sku: cols[skuI] || cols[0] || "",
      nameHy: cols[hyI] || cols[1] || "",
      nameRu: cols[ruI] || cols[hyI] || cols[1] || "",
      adgCode: cols[adgI] || cols[2] || "",
      price: Number(cols[priceI] || cols[3] || 0),
      barcode: barcodeI >= 0 ? cols[barcodeI] : undefined,
      unit: unitI >= 0 ? cols[unitI] : undefined,
      qty: qtyI >= 0 ? Number(cols[qtyI] || 0) : undefined,
    };
  }).filter((row) => row.sku && row.nameHy && row.adgCode);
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
  return [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1] ?? "");
}

export function parseXlsx(buffer: Buffer): ImportRow[] {
  const zip = readZipEntries(buffer);
  const shared = zip["xl/sharedStrings.xml"] ? xmlText(zip["xl/sharedStrings.xml"].toString("utf8")) : [];
  const sheet = zip["xl/worksheets/sheet1.xml"]?.toString("utf8") ?? "";
  const rows = [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((rowMatch) => {
    const cells = [...rowMatch[1]!.matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map((cell) => {
      const attrs = cell[1] ?? "";
      const inner = cell[2] ?? "";
      const v = inner.match(/<v>([^<]*)<\/v>/)?.[1] ?? "";
      if (attrs.includes('t="s"')) return shared[Number(v)] ?? "";
      return v;
    });
    return cells;
  });
  if (rows.length < 2) return [];
  const csv = rows.map((r) => r.join(",")).join("\n");
  return parseCsv(csv);
}
