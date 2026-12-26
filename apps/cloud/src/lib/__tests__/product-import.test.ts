import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { mapTable, parseProductFile, readDelimited, readXlsx } from "../product-import";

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
    expect(parsed.errors).toEqual([
      { line: 3, reason: "name_required" },
      { line: 4, reason: "classifier_invalid" },
      { line: 5, reason: "price_invalid" },
    ]);
  });

  it("turns scientific-notation barcodes from Excel back into digits", () => {
    const { rows } = mapTable(readDelimited("name,adg,price,barcode\nX,1905,100,4.60000000001E+12\n"));
    expect(rows[0]!.barcode).toMatch(/^\d{13}$/);
  });
});
