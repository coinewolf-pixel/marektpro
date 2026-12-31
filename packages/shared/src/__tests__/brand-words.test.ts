import { describe, expect, it } from "vitest";
import { brandCandidates, brandKey } from "../brand-words";

describe("brand words", () => {
  it("reads one brand written in three alphabets as the same", () => {
    expect(brandKey("ARARAT")).toBe("ararat");
    expect(brandKey("Арарат")).toBe("ararat");
    expect(brandKey("Արարատ")).toBe("ararat");
    expect(brandKey("Kühne")).toBe(brandKey("KUHNE"));
    expect(brandKey("Сигарон")).toBe(brandKey("Cigaronne"));
  });

  it("does not make a brand of what cannot be found in a name", () => {
    for (const empty of ["", "M", "24", "7 11", "one two three four five"]) expect(brandKey(empty), empty).toBe("");
  });

  it("offers longer combinations first", () => {
    const found = brandCandidates("Коньяк Царь Тигран 7 лет");
    expect(found.indexOf("tsar tigran")).toBeGreaterThan(-1);
    expect(found.indexOf("tsar tigran")).toBeLessThan(found.indexOf("tigran"));
  });
});
