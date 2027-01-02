import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sureForRussian } from "../classifiers";
import { openToPublicItem } from "../master-catalog";
import { atgForBrand, guessBrand, type OpenProduct } from "../open-catalog";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

/** Товар, который отсканировали: что лежит в открытой базе, то и получает карточка. */
const card = (name: string, brand = "", category = "", atgCode = "") => {
  const item: OpenProduct = { barcode: "4600000000008", name, brand, category, atgCode, source: "uhtt" };
  const { nameHy, nameRu, brand: firm, atgCode: code } = openToPublicItem(item);
  return { nameHy, nameRu, brand: firm, code };
};

beforeAll(() => {
  process.chdir(path.join(__dirname, "../../../../.."));
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "mp-cards-")), "barcodes.db");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE category (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE product (gtin INTEGER PRIMARY KEY, name TEXT, brand INTEGER, category INTEGER, source INTEGER);
    CREATE TABLE common_word (root TEXT PRIMARY KEY) WITHOUT ROWID; INSERT INTO common_word VALUES ('домашн'), ('недельк');
    CREATE TABLE brand_word (word TEXT, armenian INTEGER, brand INTEGER, PRIMARY KEY (word, armenian)) WITHOUT ROWID;
    INSERT INTO brand VALUES (1, 'Crmix'); CREATE TABLE latin_word (word TEXT PRIMARY KEY, brand INTEGER) WITHOUT ROWID; INSERT INTO latin_word VALUES ('crmix', 1), ('classic', NULL);
    CREATE TABLE brand_code (brand TEXT PRIMARY KEY, code TEXT) WITHOUT ROWID; INSERT INTO brand_code VALUES ('sahar', '2202'), ('dance legend', '3304'), ('old', '0000')`);
  db.close();
  vi.stubEnv("OPEN_CATALOG_FILE", file);
});
afterAll(() => vi.unstubAllEnvs());

describe("карточка отсканированного товара", () => {
  it("заполняется целиком, когда название русское", () => {
    expect(card("Практик огурчики пикули 370 г")).toEqual({ nameHy: "Պրակտիկ մարինացված վարունգ 370 գ", nameRu: "Практик огурчики пикули 370 г", brand: "Практик", code: "2001" });
    expect(card("Фруктис стойкий цвет")).toEqual({ nameHy: "Ֆրուկտիս կայուն գույն", nameRu: "Фруктис стойкий цвет", brand: "Garnier Fructis", code: "3305" });
  });

  it("заполняется целиком, когда название чужое", () => {
    expect(card("Ultimate Addiction Body Mist", "Lazurde")).toEqual({ nameHy: "Մարմնի բուրավետ սփրեյ Lazurde Ultimate Addiction", nameRu: "Спрей для тела Lazurde Ultimate Addiction", brand: "Lazurde", code: "3303" });
    expect(card("Ayk armyanskiy 11y 500ml", "AYK", "Коньяк", "2208").nameHy).toBe("Կոնյակ Ayk armyanskiy 11y 500 մլ");
  });

  it("не придумывает, что это за товар, если этого не сказано нигде", () => {
    expect(card("Sahar sun(shyn) 1L", "Sahar Sun")).toEqual({ nameHy: "Sahar sun(shyn) 1L", nameRu: "Sahar sun(shyn) 1L", brand: "Sahar Sun", code: "" });
  });

  it("готовое армянское название не трогает", () => {
    expect(card("Կոտլետներ հավի մսով", "Աթենք").nameHy).toBe("Կոտլետներ հավի մսով");
  });

  it("берёт код у марки, только если название не говорит о другом", () => {
    expect(card("Unknown thing", "Sahar")).toMatchObject({ code: "2202", nameHy: "Ըմպելիք Sahar Unknown thing" });
    expect(card("Карниз 3 м", "Dance Legend").code).toBe("");
    expect(atgForBrand("Old")).toBe("");
  });
});

describe("марка из названия", () => {
  it.each([
    ["Щетка crmix 2892", "Crmix"], ["Крекеры lifly постные", "Lifly"], ["Кружка classic 300 мл", ""], ["Кружка LED USB", ""], ["Шоколад chocolate", ""],
    ["Домашний огурчики", ""], ["Неделька печенье", ""], ["Печенье вафли", ""],
  ])("%s → «%s»", (name, brand) => expect(guessBrand(name)).toBe(brand));
});

describe("код по русскому названию", () => {
  it.each([
    ["Кофе натуральный жареный молотый 100 г", "", "0901"], ["Чашка с блюдцем фарфоровая 190 мл", "", "6911"], ["Банка для сыпучих продуктов 3 л", "", "3924"], ["ДЛЯ ДРУГА Корм для активных собак 10 кг", "", "2309"],
    ["Консервы алишан икра баклажанная 828 г", "", "2005"], ["Генитрон р-р для в/м введ 10 мг/мл", "", "3004"], ["Campina нежный yogurt 0.2 л", "", "0403"], ["Victoria 804 МДФ", "Комод", "9403"],
    // рисунок, вкус и аромат товара не называют
    ["Бульонница манго 126 мм", "", ""], ["Минтики лимон №10", "", ""],
    ["Чай черный гран. 100 г", "", "0902"],
    // таблетки бывают не только лекарством
    ["Витамин С таб. 500 мг №30", "", ""], ["Таблетки для посудомоечной машины таб. 30 г", "", "3402"],
  ])("%s → %s%s", (name, section, code) => expect(sureForRussian(name, section)).toBe(code));
});
