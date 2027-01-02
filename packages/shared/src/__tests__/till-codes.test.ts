import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeEan13CheckDigit } from "../barcode";
import { SECTIONS, TILL_GROUPS, assignTillCodes, cleanTillCode, findByTillCode, findTyped, needsTillCode, nextTillCode, searchGoods, tillCodeList, tillCodeOf, tillGroup, type CodedProduct } from "../till-codes";

const official = JSON.parse(readFileSync(path.join(__dirname, "../../../../data/classifiers/atg_aa_2026_official.json"), "utf8")) as { items?: Array<{ code: string }> } & Record<string, unknown>;
const codes = ((official.items ?? Object.values(official).find(Array.isArray)) as Array<{ code: string }>).map((row) => row.code);
const good = (id: string, adgCode: string, patch: Partial<CodedProduct> = {}): CodedProduct => ({ id, adgCode, nameHy: id, unit: "հատ", barcodes: [], ...patch });

describe("codes for goods without a barcode", () => {
  it("puts every official code into a category", () => {
    expect(codes.length).toBe(1228);
    const other = codes.filter((code) => tillGroup(code).id === "other");
    // «Другое» остаётся для редкого: оружие, искусство, особые позиции
    expect(new Set(other.map((code) => code.slice(0, 2)))).toEqual(new Set(["93"]));
    expect([tillGroup("0702"), tillGroup("0808"), tillGroup("1905"), tillGroup("1902"), tillGroup("1601"), tillGroup("1604"), tillGroup("4818"), tillGroup("96.02")].map((g) => g.id)).toEqual(["veg", "fruit", "bread", "grocery", "meat", "fish", "care", "service"]);
    // базилик, орехи жареные, чечевица, соль, порошок для стирки, кабель, антифриз
    expect(["1211", "2008", "0713", "2501", "3402", "8544", "3820"].map((code) => tillGroup(code).id)).toEqual(["veg", "fruit", "grocery", "grocery", "chem", "build", "auto"]);
    // сок, конфеты, мороженое, кофе, коньяк, лекарство, тарелка
    expect(["2009", "1704", "2105", "0901", "2208", "3004", "6911"].map((code) => tillGroup(code).id)).toEqual(["drinks", "sweets", "sweets", "tea", "alcohol", "pharmacy", "dishes"]);
    // на экране есть каждая категория и только один раз
    expect(SECTIONS.map((g) => g.id).sort()).toEqual(TILL_GROUPS.map((g) => g.id).sort());
    // одна и та же строка не попала в две категории
    const all = TILL_GROUPS.flatMap((g) => [...g.codes]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("gives the next free number of the category and never changes what is there", () => {
    const list = [
      good("tomato", "0702", { unit: "կգ" }), good("cucumber", "0707", { unit: "կգ" }), good("potato", "0701", { unit: "կգ", tillCode: "101" }),
      good("apple", "0808", { unit: "կգ" }), good("cheese", "0406", { unit: "կգ", weightPlu: "00102" }), good("cola", "2202", { barcodes: ["5449000000996"] }), good("lavash", "1905", { barcodes: [`041234567890${computeEan13CheckDigit("041234567890")}`] }),
    ];
    // 102 занят номером на весах, у колы есть штрихкод
    expect(Object.fromEntries(assignTillCodes(list))).toEqual({ tomato: "103", cucumber: "104", apple: "201", lavash: "301" });
    expect(nextTillCode("0702", new Set(Array.from({ length: 99 }, (_, i) => String(101 + i))))).toBe("20001");
    expect(nextTillCode("2402", new Set())).toBe("1101");
  });

  it("finds a product by its whole code only", () => {
    const list = [good("a", "0702", { tillCode: "101" }), good("b", "0707", { tillCode: "1015" }), good("c", "0406", { weightPlu: "00007" }), good("d", "0406", { tillCode: "7" })];
    expect(findByTillCode("101", list).map((p) => p.id)).toEqual(["a"]);
    expect(findByTillCode(" 0101 ", list).map((p) => p.id)).toEqual(["a"]);
    expect(findByTillCode("7", list).map((p) => p.id)).toEqual(["c", "d"]);
    for (const text of ["10", "", "молоко", "4850000000014", "1.5"]) expect(findByTillCode(text, list)).toEqual([]);
    expect([cleanTillCode("0"), cleanTillCode("123456"), cleanTillCode(null), cleanTillCode("0042")]).toEqual([null, null, null, "42"]);
  });

  it("adds what was typed only when it is clear what it is", () => {
    const goods = [
      { ...good("Պոմիդոր", "0702", { tillCode: "101" }), sku: "W-1", nameRu: "Помидоры" },
      { ...good("Կաթ 1", "0401", { barcodes: ["4850001010101"] }), sku: "77", nameRu: "Молоко 1 л" },
      { ...good("Կաթ 2", "0401", { barcodes: ["4850001010118"] }), sku: "78", nameRu: "Молоко 2 л" },
    ];
    const typed = (text: string) => findTyped(text, goods).map((p) => p.nameRu);
    expect(typed("101")).toEqual(["Помидоры"]);
    expect(typed("77")).toEqual(["Молоко 1 л"]);
    // раньше «10» находило товар по куску штрихкода и клало его в чек
    expect([typed("10"), typed("1010"), typed("  ")]).toEqual([[], [], []]);
    expect(typed("молоко")).toEqual(["Молоко 1 л", "Молоко 2 л"]);
    expect(typed("молоко 2 л")).toEqual(["Молоко 2 л"]);
    // в плитках товар с этим кодом первый, остальные совпадения ниже
    expect(searchGoods("101", [goods[1]!, goods[0]!]).map((p) => p.nameRu)).toEqual(["Помидоры", "Молоко 1 л"]);
  });

  it("lists by category in the order of numbers, without goods that are scanned", () => {
    const list = [good("b", "0707", { tillCode: "102" }), good("a", "0702", { tillCode: "101" }), good("z", "0709"), good("cola", "2202", { barcodes: ["5449000000996"] }), good("apple", "0808", { weightPlu: "5" })];
    expect(tillCodeList(list).map(({ group, goods }) => [group.id, goods.map((p) => p.id)])).toEqual([["veg", ["a", "b", "z"]], ["fruit", ["apple"]]]);
    expect(tillCodeOf(list[4]!)).toBe("5");
    expect([needsTillCode(list[3]!), needsTillCode({ unit: "կգ", barcodes: ["5449000000996"] })]).toEqual([false, true]);
  });

  it("finds a code written with spaces or zeros and notices a changed card", () => {
    const card = { id: "1", adgCode: "1905", unit: "հատ", sku: "S", nameHy: "Հաց", nameRu: "Хлеб", barcodes: ["4850001000013"], tillCode: "302" as string | null, weightPlu: null as string | null };
    const found = (text: string) => searchGoods(text, [card]).length;
    expect([findByTillCode("302", [card]), findByTillCode("0302", [card]), findByTillCode("30", [card])].map((list) => list.length)).toEqual([1, 1, 0]);
    expect([found("хле"), found("0013"), found("303")]).toEqual([1, 1, 0]);
    card.nameRu = "Лаваш";
    card.tillCode = "00303";
    card.weightPlu = " 12 ";
    expect([found("хле"), found("лава"), found("303"), findByTillCode("303", [card]).length, findByTillCode("12", [card]).length]).toEqual([0, 1, 1, 1, 1]);
  });
});
