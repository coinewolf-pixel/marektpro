import { describe, expect, it } from "vitest";
import { brandCandidates, brandKey, famousBrand } from "../brand-words";

describe("brand words", () => {
  it("reads one brand written in three alphabets as the same", () => {
    expect(brandKey("ARARAT")).toBe("ararat");
    expect(brandKey("Арарат")).toBe("ararat");
    expect(brandKey("Արարատ")).toBe("ararat");
    expect(brandKey("Kühne")).toBe(brandKey("KUHNE"));
    expect(brandKey("Сигарон")).toBe(brandKey("Cigaronne"));
  });

  it("knows how world brands are spelled here", () => {
    for (const [one, other] of [["Нескафе", "Nescafe"], ["Նեսկաֆե", "Nescafe"], ["Кока-Кола", "Coca-Cola"], ["Lay S", "Lay's"], ["LAYS", "Lay's"], ["Kit Kat", "KitKat"], ["Կամել", "Camel"]]) expect(brandKey(one!), one).toBe(brandKey(other!));
    // предлог «с» не часть марки
    expect(brandKey("Сок с мякотью")).toBe("sok s myakotyu");
    expect(brandKey("constructor")).toBe("constructor");
  });

  it("takes a brand with an everyday meaning only for goods of its own kind", () => {
    expect(famousBrand("Сигареты Camel Blue", () => "2402")).toBe("Camel");
    expect(famousBrand("Сумка camel", () => "4202")).toBe("");
    expect(famousBrand("Средство Фейри лимон", () => "3402")).toBe("Fairy");
    expect(famousBrand("Игрушка Fairy", () => "")).toBe("");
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
