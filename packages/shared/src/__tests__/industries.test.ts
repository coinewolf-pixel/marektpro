import { describe, expect, it } from "vitest";
import {
  RETAIL_INDUSTRIES,
  catalogItemVisibleForStore,
  isCrowdCatalogBarcode,
  isRetailIndustry,
  normalizeIndustries,
} from "../index";

describe("Retail industries", () => {
  it("exposes 17 bilingual verticals including All/Supermarket store mode helpers", () => {
    expect(RETAIL_INDUSTRIES).toHaveLength(17);
    expect(RETAIL_INDUSTRIES.map((row) => row.id)).toEqual([
      "grocery",
      "bakery",
      "household",
      "cosmetics",
      "auto_parts",
      "building_materials",
      "electronics",
      "pet_shop",
      "pharmacy",
      "clothing",
      "stationery",
      "kids_toys",
      "furniture",
      "sports",
      "flowers_gifts",
      "jewelry",
      "other",
    ]);
    for (const row of RETAIL_INDUSTRIES) {
      expect(row.nameHy.trim().length).toBeGreaterThan(1);
      expect(row.nameRu.trim().length).toBeGreaterThan(1);
    }
    expect(isRetailIndustry("auto_parts")).toBe(true);
    expect(normalizeIndustries(["Auto Parts", "grocery", "grocery"])).toEqual(["auto_parts", "grocery"]);
    // пекарня продаёт и чужое: соки, молоко. Без продуктовой базы сканер их не узнает
    expect(normalizeIndustries(["bakery"]).sort()).toEqual(["bakery", "grocery"]);
  });

  it("keeps specialized shops isolated unless they enable more sectors or allIndustries", () => {
    const auto = { industries: ["auto_parts"], allIndustries: false };
    expect(catalogItemVisibleForStore("auto_parts", auto)).toBe(true);
    expect(catalogItemVisibleForStore("grocery", auto)).toBe(false);
    expect(catalogItemVisibleForStore("building_materials", auto)).toBe(false);
    expect(catalogItemVisibleForStore("grocery", auto, true)).toBe(true);
    expect(catalogItemVisibleForStore("grocery", { industries: ["grocery", "household"], allIndustries: false })).toBe(true);
    expect(catalogItemVisibleForStore("auto_parts", { industries: ["grocery"], allIndustries: true })).toBe(true);
  });

  it("accepts crowd barcodes and rejects short or scale-label codes", () => {
    expect(isCrowdCatalogBarcode("4850003000011")).toBe(true);
    expect(isCrowdCatalogBarcode("12345")).toBe(false);
    expect(isCrowdCatalogBarcode("ABC123456")).toBe(false);
  });
});
