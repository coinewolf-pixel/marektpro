import { describe, expect, it } from "vitest";
import { filterQuickTileProducts, parseBooleanFlag, suggestQuickTile } from "../quick-tile.js";

describe("POS quick tiles", () => {
  it("shows only pinned active products", () => {
    const tiles = filterQuickTileProducts([
      { id: "1", isQuickTile: true, isActive: true },
      { id: "2", isQuickTile: false, isActive: true },
      { id: "3", isQuickTile: true, isActive: false },
    ]);
    expect(tiles.map((p) => p.id)).toEqual(["1"]);
  });

  it("suggests a quick tile for barcode-less products", () => {
    expect(suggestQuickTile([])).toBe(true);
    expect(suggestQuickTile(["", "  "])).toBe(true);
    expect(suggestQuickTile(["4850003000016"])).toBe(false);
  });

  it("parses spreadsheet boolean flags", () => {
    expect(parseBooleanFlag("true")).toBe(true);
    expect(parseBooleanFlag("0")).toBe(false);
    expect(parseBooleanFlag("", true)).toBe(true);
  });
});
