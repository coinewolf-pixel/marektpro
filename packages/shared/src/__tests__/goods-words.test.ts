import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sameWord, suggestClassifiers, sureAmong, sureClassifier, type ClassifierItem } from "../classifier-search";
import { describeForeign, describeRussian, kindOfCode } from "../goods-kind";
import { goodsNames, goodsRows } from "../goods-words";
import { armenianName, shortArmenianName } from "../russian-name";
import { goodsPhrase, translateName } from "../translate-name";

const file = JSON.parse(readFileSync(path.join(__dirname, "../../../../data/classifiers/atg_aa_2026_official.json"), "utf8")) as { items: Array<{ code: string; name_hy: string; name_ru: string }> };
const official: ClassifierItem[] = file.items.map((item) => ({ code: item.code, nameHy: item.name_hy, nameRu: item.name_ru, kind: "goods" }));
const codes = new Set(official.map((item) => item.code));
const sure = (name: string) => sureClassifier(official, name, name);
const fits = (code: string) => (phrase: string) => suggestClassifiers(official, phrase, phrase).some((hit) => hit.code === code);

describe("список товаров", () => {
  it("знает только официальные коды и пишет по-армянски армянскими буквами", () => {
    for (const row of goodsRows()) for (const code of row.codes) expect(codes.has(code), `${code} ${row.ru[0]}`).toBe(true);
    for (const { ru, hy } of goodsNames()) if (hy !== "==") expect(hy, ru[0]).toMatch(/^[Ա-Ֆա-և][Ա-Ֆա-և -]*$/);
  });

  it("у каждого общего названия есть официальный код и оба языка", () => {
    for (const code of codes) {
      const kind = kindOfCode(code);
      if (kind) expect([kind.hy, kind.ru].every(Boolean), code).toBe(true);
    }
    expect(kindOfCode("3305")).toEqual({ hy: "Մազերի խնամքի միջոց", ru: "Средство для волос" });
    expect(kindOfCode("1901")).toBeNull();
  });
});

describe("код по названию", () => {
  it.each([
    ["Огурчики пикули", "2001"], ["Кондиционер для белья", "3809"], ["Тоник для лица", "3304"], ["Трусы жен", "6108"], ["Дрель", "8467"], ["Корм для собак", "2309"],
    ["Ultimate Addiction Body Mist", "3303"], ["Milk chocolate cookies", "1905"], ["Honey & milk soap", "3401"], ["Organic maple syrup", "1702"], ["Huile d'olive 75cl", "1509"], ["Whole milk yogurt 32oz", "0403"], ["Gluten free pasta", "1902"], ["Thé vert à la menthe", "0902"],
  ])("%s → %s", (name, code) => expect(sure(name)).toBe(code));

  it("не путает слова с одинаковым началом", () => {
    for (const [a, b] of [["фруктис", "фруктоза"], ["пена", "пенал"], ["лес", "леска"], ["гвозди", "гвоздика"], ["баранки", "бараньи"], ["ֆրուկտիս", "ֆրուկտոզա"]] as const) expect(sameWord(a, b), `${a} ${b}`).toBe(0);
    for (const [a, b] of [["огурчик", "огурчики"], ["подсолнечное", "подсолнечный"], ["йогурт", "йогуртный"], ["сыр", "сыры"]] as const) expect(sameWord(a, b), `${a} ${b}`).toBeGreaterThan(0);
  });

  it("не выбирает за человека, когда по названию не понять, и не принимает артикул за код", () => {
    for (const name of ["Тарелка", "Брюки", "Чайник", "crd 9307c", "Sahar sun(shyn) 1L"]) expect(sure(name), name).toBe("");
    expect(suggestClassifiers(official, "Фруктис стойкий цвет").map((hit) => hit.code)).toEqual(["3305"]);
  });

  it("уточняет код внутри возможных", () => {
    const cups = new Set(["6911", "6912", "7013"]);
    expect(sureAmong(official, "Чашка с рыбкой фарфоровая", cups)).toBe("6911");
    expect(sureAmong(official, "Чашка с рыбкой", cups)).toBe("");
  });
});

describe("название", () => {
  it("называет сам товар, а имя на упаковке не переводит", () => {
    expect(goodsPhrase("Ultimate Addiction Body Mist", fits("3303"))).toEqual({ hy: "Մարմնի բուրավետ սփրեյ", ru: "спрей для тела", rest: "Ultimate Addiction" });
    expect(goodsPhrase("Jus de l'argousier", fits("2009"))).toMatchObject({ hy: "Հյութ", rest: "argousier" });
    expect(goodsPhrase("Honey & milk soap", fits("3401"))).toMatchObject({ hy: "Օճառ", rest: "Honey & milk" });
    expect(goodsPhrase("Caprice", fits("1905"))).toBeNull();
  });

  it.each([
    ["Ultimate Addiction Body Mist 250ml", "Lazurde", "3303", "Մարմնի բուրավետ սփրեյ Lazurde Ultimate Addiction 250 մլ", "Спрей для тела Lazurde Ultimate Addiction 250 мл"],
    ["Milgrad Cherry yn 500ml a zu y", "MILGRAD", "0403", "Կաթնաթթվային մթերք Milgrad Cherry 500 մլ", "Кисломолочный продукт Milgrad Cherry 500 мл"],
    ["Kit Kat mini caramel", "KITKAT", "1806", "Շոկոլադե քաղցրավենիք Kit Kat mini caramel", "Шоколадное изделие Kit Kat mini caramel"],
    ["Imperial leather 75cl", "Cussons Imperial Leather", "3401", "Լվացվելու միջոց Cussons Imperial Leather 750 մլ", "Средство для мытья тела Cussons Imperial Leather 750 мл"],
  ])("%s", (name, brand, code, hy, ru) => expect(describeForeign(name, brand, code, null, fits(code))).toEqual({ nameHy: hy, nameRu: ru }));

  it("раздел источника точнее общего слова, а без них имени нет", () => {
    expect(describeForeign("Ayk 11y 500ml", "AYK", "2208", { hy: "Կոնյակ", ru: "Коньяк" }, () => false)?.nameHy).toBe("Կոնյակ Ayk 11y 500 մլ");
    expect(describeForeign("Ayk", "AYK", "9999", null, () => false)).toBeNull();
    expect(describeRussian("Капитан припасов вишневый 1 л", "Капитан Припасов")).toBe("Капитан Припасов 1 լ");
  });

  it("не складывает два товара в один", () => {
    expect(translateName("Strawberry yogurt")?.nameHy).toBe("Յոգուրտ ելակ");
    expect(translateName("Pancake syrup shampoo")).toBeNull();
  });

  it("говорит, чего в товаре нет", () => {
    expect(armenianName("Сковорода без крышки")).toBe("Թավա առանց կափարիչի");
    expect(shortArmenianName("Сковорода без загогулины 24 см")).toBe("Թավա 24 սմ");
  });
});
