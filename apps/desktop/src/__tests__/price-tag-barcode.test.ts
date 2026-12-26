import { describe, expect, it } from "vitest";
import { buildBarcode, buildPriceTag } from "../devices/thermal-printer";

describe("price tags print a real scannable barcode", () => {
  it("EAN-13 uses GS k 67 with 13 ASCII digits", () => {
    const bytes = buildBarcode("0412345678905");
    const start = bytes.indexOf(Buffer.from([0x1d, 0x6b, 67, 13]));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(bytes.subarray(start + 4, start + 17).toString("ascii")).toBe("0412345678905");
  });

  it("EAN-8 and other codes use the matching symbology", () => {
    expect(buildBarcode("12345670").includes(Buffer.from([0x1d, 0x6b, 68, 8]))).toBe(true);
    const code128 = buildBarcode("MP-77");
    expect(code128.includes(Buffer.from([0x1d, 0x6b, 73]))).toBe(true);
    expect(code128.includes(Buffer.from("{BMP-77", "ascii"))).toBe(true);
  });

  it("a tag for a product without a barcode prints name and price only", () => {
    const tag = buildPriceTag({ productName: "Hac", barcode: "", priceAmd: 250, unit: "հատ", adgCode: "1905" }, 80);
    expect(tag.includes(Buffer.from([0x1d, 0x6b]))).toBe(false);
    const withCode = buildPriceTag({ productName: "Hac", barcode: "0412345678905", priceAmd: 250, unit: "հատ", adgCode: "1905" }, 80);
    expect(withCode.includes(Buffer.from([0x1d, 0x6b, 67, 13]))).toBe(true);
  });
});
