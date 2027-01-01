import { describe, expect, it } from "vitest";
import { fillBrands } from "../brands.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

function base(brands: string[], rows: Array<[gtin: number, name: string, brand: number | null]>) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE draft (gtin INTEGER PRIMARY KEY, name TEXT, score INTEGER, brand INTEGER, category INTEGER, source INTEGER)");
  brands.forEach((name, i) => db.prepare("INSERT INTO brand VALUES (?, ?)").run(i + 1, name));
  for (const [gtin, name, brand] of rows) db.prepare("INSERT INTO draft VALUES (?, ?, 0, ?, NULL, 1)").run(gtin, name, brand);
  const result = fillBrands(db);
  const brandOf = (gtin: number) => (db.prepare("SELECT b.name AS name FROM draft d LEFT JOIN brand b ON b.id = d.brand WHERE d.gtin = ?").get(gtin) as { name: string | null }).name;
  return { db, result, brandOf };
}

describe("марка из названия", () => {
  it("берёт слово, которое почти всегда означает марку, и не берёт обычное", () => {
    const jackpot = Array.from({ length: 5 }, (_, i): [number, string, number] => [100 + i, `Сигареты Jackpot ${i}`, 1]);
    // «Gold» есть у пяти разных марок и только у одной из них это сама марка
    const gold = Array.from({ length: 9 }, (_, i): [number, string, number] => [200 + i, `Кофе Gold ${i}`, i < 5 ? 2 : 3]);
    const { result, brandOf } = base(["Jackpot", "GOLD", "Nescafe"], [...jackpot, ...gold, [300, "Сигареты jackpot Gold", null], [301, "Чай Gold", null]]);
    expect(brandOf(300)).toBe("Jackpot");
    expect(brandOf(301)).toBeNull();
    expect(brandOf(205)).toBe("Nescafe");
    expect(result.filled).toBe(1);
  });

  it("хозяин марки в графе «марка» слову не противоречит, а другая марка в названии противоречит", () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, i): [number, string, number] => [100 + i, `Кофе Nescafe ${i}`, 1]),
      ...Array.from({ length: 3 }, (_, i): [number, string, number] => [200 + i, `Кофе Nescafe растворимый ${i}`, 2]),
      ...Array.from({ length: 7 }, (_, i): [number, string, number] => [300 + i, `Чай Lemon ${i}`, 3]),
      ...Array.from({ length: 3 }, (_, i): [number, string, number] => [400 + i, `Чай Tess Lemon ${i}`, 4]),
    ];
    const { brandOf } = base(["Nescafe", "Nestle", "LEMON", "Tess"], [...rows, [500, "Кофе Нескафе 100 г", null], [501, "Печенье Lemon", null]]);
    expect(brandOf(500)).toBe("Nescafe");
    expect(brandOf(501)).toBeNull();
  });

  it("для армянских кодов хватает двух товаров, а написание букв не важно", () => {
    const { db, brandOf } = base(["AVSHAR"], [
      [4850041000011, "Коньяк Avshar 3 года", 1],
      [4850041000028, "Avshar brandy 5y", 1],
      [4850041000691, "Коньяк авшар ардвин 250 мл", null],
      [4600000000017, "Коньяк авшар", null],
    ]);
    expect(brandOf(4850041000691)).toBe("AVSHAR");
    expect(brandOf(4600000000017)).toBeNull();
    expect(db.prepare("SELECT word, armenian FROM brand_word").all()).toEqual([{ word: "avshar", armenian: 1 }]);
  });

  it("у одной фирмы хватает двух товаров с маркой, а чужая марка исправляется", () => {
    const code = (tail: number) => 4860001120000 + tail;
    const { result, brandOf } = base(["Натахтари", "Nanik", "Kasris", "GOLD"], [
      [code(1), "Напиток натахтари груша", 1],
      [code(2), "Напиток натахтари тархун", 1],
      [code(3), "Напиток натахтари барбарис", 1],
      [code(4), "Напиток лимонад натахтари груша 1л", 2],
      [code(5), "Натахтари саперави", null],
      [code(6), "Kasris 0,5 l", 3],
      [code(7), "Чай Gold", null],
      [4600000000017, "Натахтари саперави", null],
    ]);
    expect(brandOf(code(5))).toBe("Натахтари");
    expect(brandOf(code(4))).toBe("Натахтари");
    expect(brandOf(code(6))).toBe("Kasris");
    expect(brandOf(code(7))).toBeNull();
    // у другой фирмы двух товаров ещё мало
    expect(brandOf(4600000000017)).toBeNull();
    expect(result).toMatchObject({ filled: 1, corrected: 1 });
  });
});
