import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifierDoubt, rankClassifiers, sameWord, searchWords, suggestClassifiers, sureClassifier, type ClassifierItem } from "../classifier-search";
import { RETAIL_BRANDS, RETAIL_WORDS } from "../classifier-words";

const file = (name: string) => JSON.parse(readFileSync(path.resolve(__dirname, "../../../../data/classifiers", name), "utf8")) as { items: Array<{ code: string; name_hy: string; name_ru?: string; kind?: string }> };
const official: ClassifierItem[] = [
  ...file("atg_aa_2026_official.json").items.map((i) => ({ code: i.code, nameHy: i.name_hy, nameRu: i.name_ru!, kind: "goods" as const })),
  ...file("adgt_services_official.json").items.filter((i) => i.kind === "service").map((i) => ({ code: i.code, nameHy: i.name_hy, nameRu: i.name_hy, kind: "service" as const })),
];
const first = (name: string) => suggestClassifiers(official, name)[0]?.code;

describe("ԱՏԳ code by the name of a product", () => {
  it("offers only codes of the official list", () => {
    const codes = new Set(official.map((i) => i.code));
    for (const line of `${RETAIL_WORDS}\n${RETAIL_BRANDS}`.split("\n").filter(Boolean)) {
      for (const code of line.split("|")[0]!.replace("~", "").split(",")) expect(codes.has(code), line.slice(0, 60)).toBe(true);
    }
  });

  it("finds the code for everyday names in both languages", () => {
    const expected: Record<string, string> = {
      "Молоко 1 л": "0401", "Կաթ 3.2% 1լ": "0401", "Мацун": "0403", "Լոռի պանիր կգ": "0406", "Сметана 20%": "0403", "Հաց մատնաքաշ": "1905", "Хлеб": "1905",
      "Խնձորի հյութ 1լ": "2009", "Сок яблоко Yan 1л": "2009", "Coca-Cola 0.5л": "2202", "Fanta апельсин": "2202", "Вода Джермук": "2201", "Туалетная вода": "3303",
      "Туалетная бумага 4 шт": "4818", "Зубная паста Colgate": "3306", "Томатная паста": "2002", "Зубная щётка": "9603", "Шампунь Nivea 400мл": "3305", "Стиральный порошок Ariel 3кг": "3402",
      "Масло подсолнечное": "1512", "Масло сливочное 82%": "0405", "Моторное масло 5W-40": "2710", "Кофе растворимый": "2101", "Кофе в зёрнах": "0901", "Чай чёрный": "0902", "Холодный чай": "2202",
      "Пиво безалкогольное": "2202", "Գարեջուր Կիլիկիա": "2203", "Շոկոլադե պաղպաղակ": "2105", "Сникерс 50 г": "1806", "Lays сметана и лук 140г": "2005", "Marlboro Gold": "2402",
      "Батарейки AA": "8506", "Гвозди 100мм": "7317", "Саморез 3.5x35": "7318", "Краска для волос": "3305", "Краска белая": "3208", "Антифриз": "3820", "Парацетамол 500мг": "3004",
      "Футболка мужская": "6109", "Джинсы женские": "6204", "Носки": "6115", "Подгузники Pampers 4": "9619", "Кабель USB Type-C": "8544", "Ремонт обуви": "95.23",
    };
    for (const [name, code] of Object.entries(expected)) expect(first(name), name).toBe(code);
  });

  it("fills the code by itself only when nothing else fits", () => {
    const sure = (name: string) => sureClassifier(official, name, name);
    // импорт в открытых базах подписан на своём языке
    expect(["Grapefruit juice", "Vanilla Ice Cream", "Shampooing doux", "Käse Gouda", "Сок яблочный Yan 1 л"].map(sure)).toEqual(["2009", "2105", "3305", "0406", "2009"]);
    // марка и вкус латиницей товару не мешают
    expect(sure("LAYS Чипсы Oven Baked Yoghurt with Herbs 110 г")).toBe("2005");
    // назван вкус, а не товар; название ни о чём
    expect(["Oven baked yoghurt with herbs flavour", "Новинка", ""].map(sure)).toEqual(["", "", ""]);
  });

  it("does not guess when the name says nothing", () => {
    for (const name of ["", "Xyzabc", "123", "0.5 л", "Новинка"]) expect(suggestClassifiers(official, name), name).toEqual([]);
  });

  it("does not take a similar word for the same one", () => {
    expect(sameWord("вода", "водка")).toBe(0);
    expect(sameWord("молоко", "молотки")).toBe(0);
    expect(sameWord("կանացի", "կանաչի")).toBe(0);
    expect(sameWord("сигареты", "сигарета")).toBeGreaterThan(0);
    expect(searchWords("Молоко «Ани» 3,2% 1 л")).toEqual(["молоко", "ани"]);
  });
});

describe("a code that contradicts the name", () => {
  const doubt = (code: string, hy: string, ru = "") => classifierDoubt(official, code, hy, ru)?.code ?? null;

  it("notices cigarettes registered as fodder and names the right code", () => {
    expect(doubt("1214", "Ծխախոտ", "Сигарет")).toBe("2402");
    expect(doubt("1214", "Ծխախոտ")).toBe("2402");
    expect(doubt("2402", "Կաթ", "Молоко 3,2%")).toBe("0401");
  });

  it("keeps silent when the code fits, the name says nothing or it is a service", () => {
    expect(doubt("2402", "Ծխախոտ", "Сигареты Ararat")).toBeNull();
    expect(doubt("2404", "Ծխախոտի ստիկ", "Стики")).toBeNull();
    expect(doubt("1214", "Ապրանք 5", "Товар 5")).toBeNull();
    expect(doubt("47.11", "Ծխախոտ", "Сигареты")).toBeNull();
    expect(doubt("", "Ծխախոտ", "Сигареты")).toBeNull();
  });

  it("does not take cosmetics and stationery for something else", () => {
    for (const [name, code] of [
      ["Карандаш для глаз водостойкий", "3304"],
      ["Тени для век 4 цвета", "3304"],
      ["Кондиционер для белья 1 л", "3809"],
      ["Парфюмерная вода 50 мл", "3303"],
      ["Книга записная A6", "4820"],
      ["Маркер текстовый жёлтый", "9608"],
      ["Лакомство для собак с курицей", "2309"],
    ] as const) expect(doubt(code, name, name), name).toBeNull();
  });
});

describe("search in the full list", () => {
  it("ignores case, finds by digits and shows the whole group", () => {
    expect(rankClassifiers(official, "молоко")[0]!.code).toBe("0401");
    expect(rankClassifiers(official, "МОЛОКО")[0]!.code).toBe("0401");
    expect(rankClassifiers(official, "0401").map((h) => h.code)).toEqual(["0401"]);
    expect(rankClassifiers(official, "04", 60).every((h) => h.code.startsWith("04"))).toBe(true);
    expect(rankClassifiers(official, "04", 60).length).toBe(10);
    expect(rankClassifiers(official, "95.2").map((h) => h.code)).toContain("95.23");
  });
  it("knows every official heading and service class", () => {
    expect(official.filter((i) => i.kind === "goods")).toHaveLength(1228);
    expect(official.filter((i) => i.kind === "service")).toHaveLength(322);
    for (const item of official) expect(rankClassifiers(official, item.code).map((h) => h.code), item.code).toContain(item.code);
  });
});
