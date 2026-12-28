import { describe, expect, it } from "vitest";
import { ScanBuffer, barcodeModules, buildLabelsHtml, physicalDigit } from "../index";

function scan(buffer: ScanBuffer, keys: Array<{ key: string; code: string }>, stepMs = 8) {
  let at = 1_000;
  for (const key of keys) buffer.feed(key, (at += stepMs));
  return buffer.feed({ key: "Enter", code: "Enter" }, at + stepMs);
}
// армянская раскладка: вместо цифр приходят буквы и знаки
const ARMENIAN: Record<string, string> = { "0": "օ", "1": ":", "2": "ձ", "3": "յ", "4": "՛", "5": ",", "6": "-", "7": ".", "8": "«", "9": "»" };

describe("scanner input", () => {
  it("restores the barcode under an Armenian keyboard layout", () => {
    const keys = [..."4850000000013"].map((d) => ({ key: ARMENIAN[d]!, code: `Digit${d}` }));
    expect(scan(new ScanBuffer(), keys)).toBe("4850000000013");
  });
  it("does not treat a typed name as a barcode", () => {
    const keys = [..."kat5"].map((c) => ({ key: c, code: /\d/.test(c) ? `Digit${c}` : `Key${c.toUpperCase()}` }));
    expect(scan(new ScanBuffer(), keys)).toBeNull();
  });
  it("forgets an old tail before a new scan", () => {
    const buffer = new ScanBuffer();
    buffer.feed({ key: "9", code: "Digit9" }, 100);
    expect(scan(buffer, [..."12345678"].map((d) => ({ key: d, code: `Digit${d}` })))).toBe("12345678");
  });
  it("ignores shifted digit keys", () => {
    expect(physicalDigit("Digit2", true)).toBeNull();
    expect(physicalDigit("Numpad7")).toBe("7");
  });
});

describe("barcode label", () => {
  it("encodes EAN-13 to the reference pattern", () => {
    // эталон из описания стандарта для 5901234123457
    expect(barcodeModules("5901234123457")).toBe(
      "10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101"
    );
  });
  it("encodes EAN-8, UPC-A and Code 128 and rejects non-ASCII", () => {
    expect(barcodeModules("96385074")).toBe("1010001011010111101111010110111010101001110111001010001001011100101");
    expect(barcodeModules("036000291452")).toHaveLength(95);
    expect(barcodeModules("A-102")).toHaveLength(11 * 7 + 13);
    expect(barcodeModules("կոդ")).toBeNull();
  });
  it("prints one page per copy and escapes the name", () => {
    const html = buildLabelsHtml([{ name: "Կաթ <1լ>", priceAmd: 1620, unit: "հատ", barcode: "5901234123457", copies: 3 }], "58x40");
    expect(html.match(/<section>/g)).toHaveLength(3);
    expect(html).toContain("Կաթ &#60;1լ&#62;");
    expect(html).toContain("size:58mm 40mm");
  });
});
