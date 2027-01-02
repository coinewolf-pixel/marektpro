import { expect, it } from "vitest";
import { learnKinds, learnLatin } from "../kinds";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

function base(rows: Array<[name: string, brand: string, category?: string]>) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT UNIQUE); CREATE TABLE category (id INTEGER PRIMARY KEY, name TEXT UNIQUE);
    CREATE TABLE product (gtin INTEGER PRIMARY KEY, name TEXT, brand INTEGER, category INTEGER, source INTEGER)`);
  rows.forEach(([name, brand, category], i) => {
    db.prepare("INSERT OR IGNORE INTO brand (name) VALUES (?)").run(brand);
    if (category) db.prepare("INSERT OR IGNORE INTO category (name) VALUES (?)").run(category);
    db.prepare("INSERT INTO product VALUES (?, ?, (SELECT id FROM brand WHERE name = ?), (SELECT id FROM category WHERE name = ?), 1)").run(i + 1, name, brand, category ?? null);
  });
  return db;
}
const times = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

it("марка одного вида товаров даёт код, а марка разных товаров нет", () => {
  const db = base([
    ...times(6, (i): [string, string] => [`Шампунь Локон ${i}00 мл`, "Локон"]),
    ["Локон стойкий цвет", "ЛОКОН"],
    ...times(5, (i): [string, string] => [`Шампунь Двойка ${i}`, "Двойка"]),
    ...times(5, (i): [string, string] => [`Зубная паста Двойка ${i}`, "Двойка"]),
    ...times(4, (i): [string, string, string] => [`Тройка ${i}`, "Тройка", "Пиво"]),
  ]);
  expect(learnKinds(db)).toBe(1);
  expect(db.prepare("SELECT brand, code FROM brand_code").all()).toEqual([{ brand: "lokon", code: "3305" }]);
});

it("латинское слово считает маркой, только если она у таких товаров и указана", () => {
  const db = base([
    ["Щетка crmix 2892", "Crmix"],
    ["Кружка classic 300 мл", "Crmix"],
    ["Кружка classic 200 мл", "Дулево"],
  ]);
  learnLatin(db);
  expect(db.prepare("SELECT w.word AS word, b.name AS brand FROM latin_word w LEFT JOIN brand b ON b.id = w.brand ORDER BY word").all()).toEqual([
    { word: "classic", brand: null },
    { word: "crmix", brand: "Crmix" },
  ]);
});
