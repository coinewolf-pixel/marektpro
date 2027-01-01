import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifierMenu, suggestClassifiers, type ClassifierItem } from "../classifier-search";
import { READY_GOODS, READY_GROUPS, findReady, readyPicks } from "../ready-goods";
import { SECTIONS } from "../till-codes";
import { UNITS } from "../weigh";

const official: ClassifierItem[] = (JSON.parse(readFileSync(path.resolve(__dirname, "../../../../data/classifiers/atg_aa_2026_official.json"), "utf8")) as { items: Array<{ code: string; name_hy: string; name_ru: string }> }).items
  .map((i) => ({ code: i.code, nameHy: i.name_hy, nameRu: i.name_ru, kind: "goods" as const }));

describe("goods without a barcode that only need a price", () => {
  it("has a real code, a unit and both names for every line, without repeats", () => {
    const codes = new Set(official.map((i) => i.code));
    expect(READY_GOODS.length).toBeGreaterThan(500);
    for (const good of READY_GOODS) {
      expect(codes.has(good.adgCode), good.nameRu).toBe(true);
      expect((UNITS as readonly string[]).includes(good.unit), good.nameRu).toBe(true);
      expect(good.nameHy, good.nameRu).toMatch(/^[ա-ևԱ-Ֆ ,]+$/);
      expect(good.nameRu).toMatch(/^[а-яёА-ЯЁ ,()-]+$/);
    }
    for (const key of ["nameHy", "nameRu"] as const) expect(new Set(READY_GOODS.map((g) => g[key].toLowerCase())).size).toBe(READY_GOODS.length);
  });

  it("agrees with the hint given for the same name in the product card", () => {
    for (const { nameHy, nameRu, adgCode } of READY_GOODS) {
      for (const [hy, ru] of [[nameHy, ""], ["", nameRu]] as const) {
        const hits = suggestClassifiers(official, hy, ru).map((h) => h.code);
        if (hits.length > 0) expect(hits, `${hy}${ru}`).toContain(adgCode);
      }
    }
  });

  it("loses nothing when it is split into categories", () => {
    expect(READY_GROUPS.reduce((sum, { goods }) => sum + goods.length, 0)).toBe(READY_GOODS.length);
    expect(READY_GROUPS.slice(0, 3).map(({ group }) => group.id)).toEqual(["veg", "fruit", "bread"]);
    expect(READY_GROUPS.some(({ group }) => group.id === "other")).toBe(false);
  });

  it("gives every everyday section enough to choose from", () => {
    const size = (id: string) => READY_GROUPS.find(({ group }) => group.id === id)?.goods.length ?? 0;
    for (const [id, least] of Object.entries({ veg: 50, fruit: 60, bread: 30, milk: 25, meat: 45, fish: 25, grocery: 80, sweets: 25, tea: 12, dishes: 20, home: 20, pets: 15, build: 35, clothes: 20, office: 12 })) {
      expect(size(id), id).toBeGreaterThanOrEqual(least);
    }
  });

  it("takes only the price and the unit from the request", () => {
    expect(readyPicks([{ name: "Помидоры", priceAmd: 250, unit: "կգ", adgCode: "2402", nameHy: "x" }])).toEqual([{ adgCode: "0702", unit: "կգ", nameHy: "Լոլիկ", nameRu: "Помидоры", salePriceAmd: 250 }]);
    expect(readyPicks([{ name: "Петрушка, пучок", priceAmd: 150, unit: "ведро" }])[0]!.unit).toBe("հատ");
    expect(readyPicks([null, { name: "Нет такого", priceAmd: 1 }, { name: "Огурцы", priceAmd: 0 }, { name: "Огурцы", priceAmd: 1.5 }, { name: "Огурцы", priceAmd: 99_999_999 }])).toEqual([]);
    expect(readyPicks([{ name: "Огурцы", priceAmd: 5 }, { name: "Огурцы", priceAmd: 6 }])).toHaveLength(1);
    expect(readyPicks("x")).toEqual([]);
  });

  it("knows the product by either name", () => {
    const tomato = READY_GOODS[0]!;
    expect(findReady(tomato, [{ nameHy: "помидоры ", nameRu: "" }])).toBeDefined();
    expect(findReady(tomato, [{ nameHy: "ԼՈԼԻԿ", nameRu: "томат" }])).toBeDefined();
    expect(findReady(tomato, [{ nameHy: "Չերի լոլիկ", nameRu: "Помидоры черри" }])).toBeUndefined();
  });
});

describe("codes by category for the product card", () => {
  it("lists every everyday code once, with words people use", () => {
    for (const locale of ["hy", "ru"] as const) {
      const menu = classifierMenu(locale);
      const codes = menu.flatMap(({ items }) => items.map((i) => i.code));
      expect(new Set(codes).size).toBe(codes.length);
      for (const { adgCode } of READY_GOODS) expect(codes, adgCode).toContain(adgCode);
      expect(menu.map(({ group }) => group.id)).toEqual(SECTIONS.map((g) => g.id).filter((id) => menu.some(({ group }) => group.id === id)));
      expect(menu.flatMap(({ items }) => items).every((i) => i.words.length > 0)).toBe(true);
    }
    expect(classifierMenu("ru")[0]!.items.find((i) => i.code === "0702")!.words).toMatch(/^Помидор/);
  });
});
