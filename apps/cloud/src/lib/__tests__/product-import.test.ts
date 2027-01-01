import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { importProblems, mapTable, parseProductFile, readDelimited, readLineCodes, readXlsx } from "../product-import";

function xlsx(sheetRows: string, shared: string[] = []): Buffer {
  const sst = `<?xml version="1.0"?><sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`;
  const sheet = `<?xml version="1.0"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`;
  return Buffer.from(zipSync({ "xl/sharedStrings.xml": strToU8(sst), "xl/worksheets/sheet1.xml": strToU8(sheet) }));
}

describe("product import from Excel / CSV", () => {
  it("reads a Russian-header CSV with semicolons, decimal commas and goods without barcode", () => {
    const csv = "\uFEFFНаименование;Код ԱՏԳ ԱԱ;Цена;Штрихкод;Остаток;Ед.\nХлеб;1905;250,50;;12;шт\n\"Молоко; 1 л\";0401;520;4600000000017;5;шт\n";
    const { rows, errors } = parseProductFile("goods.csv", Buffer.from(csv));
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ nameHy: "Хлеб", adgCode: "1905", price: 250.5, qty: 12, barcode: undefined });
    expect(rows[1]!.nameHy).toBe("Молоко; 1 л");
    expect(rows[1]!.barcode).toBe("4600000000017");
  });

  it("restores a 4-digit ԱՏԳ ԱԱ code that Excel turned into a number and keeps columns aligned with empty cells", () => {
    const rows =
      `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>` +
      // штрихкод (D) пустой, цена (C) есть; ячейка B содержит число 401 вместо 0401
      `<row r="2"><c r="A2" t="inlineStr"><is><t>Կաթ &amp; սերուցք</t></is></c><c r="B2"><v>401</v></c><c r="C2"><v>690</v></c></row>`;
    const buf = xlsx(rows, ["Название", "АТГ", "Цена", "Штрихкод"]);
    const table = readXlsx(buf);
    expect(table[1]![0]).toBe("Կաթ & սերուցք");
    expect(table[1]![3] ?? "").toBe("");
    const parsed = parseProductFile("a.xlsx", buf);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ adgCode: "0401", price: 690, nameHy: "Կաթ & սերուցք" });
  });

  it("reports every bad row by its Excel line number instead of silently dropping it", () => {
    const parsed = mapTable(
      readDelimited("name,adg,price\nOk,1905,100\n,1905,100\nBadCode,9999,100\nBadPrice,1905,abc\n")
    );
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors.map(({ line, reason }) => ({ line, reason }))).toEqual([
      { line: 3, reason: "name_required" },
      { line: 4, reason: "classifier_invalid" },
      { line: 5, reason: "price_invalid" },
    ]);
  });

  it("lets the shop choose missing ԱՏԳ codes on the screen instead of editing the file", () => {
    const file = readDelimited("название;цена;атг\nМолоко 1 л;620;\nШампунь;1500;9999\nХлеб;250;1905\nДеталь XZ;100;\n");
    const problems = importProblems(mapTable(file).errors);
    expect(problems.needCode.map((r) => [r.line, r.given, r.suggestions[0]?.code])).toEqual([[2, "", "0401"], [3, "9999", "3305"], [5, "", undefined]]);
    const done = mapTable(file, readLineCodes(JSON.stringify({ 2: "0401", 3: "3305", 5: "7326" })));
    expect(done.errors).toEqual([]);
    expect(done.rows.map((r) => r.adgCode)).toEqual(["0401", "3305", "1905", "7326"]);
    // выдуманный код, присланный мимо экрана, не проходит
    expect(mapTable(file, { 2: "0000", 3: "3305", 5: "7326" }).errors).toMatchObject([{ line: 2, reason: "classifier_invalid" }]);
    expect(readLineCodes("не json")).toEqual({});
  });

  it("asks to fix prices in the file first, and only then about the codes", () => {
    const problems = importProblems(mapTable(readDelimited("название;цена\nМолоко;620\nСыр;abc\n")).errors);
    expect(problems).toMatchObject({ errorCount: 1, errors: [{ line: 3, reason: "price_invalid" }], needCode: [] });
  });

  it("turns scientific-notation barcodes from Excel back into digits", () => {
    const { rows } = mapTable(readDelimited("name,adg,price,barcode\nX,1905,100,4.60000000001E+12\n"));
    expect(rows[0]!.barcode).toMatch(/^\d{13}$/);
  });

  it("reads the wholesale price and the quantity it starts from", () => {
    const read = (row: string) => parseProductFile("g.csv", Buffer.from(`название;цена;оптовая цена;опт от;код атг\n${row}`));
    expect(read("Вода;200;150;10;2201").rows[0]).toMatchObject({ price: 200, wholesalePrice: 150, wholesaleFrom: 10 });
    expect(read("Вода;200;;;2201").rows[0]).toMatchObject({ wholesalePrice: null, wholesaleFrom: null });
    expect(read("Вода;200;дорого;;2201").errors).toMatchObject([{ reason: "price_invalid" }]);
  });
});
