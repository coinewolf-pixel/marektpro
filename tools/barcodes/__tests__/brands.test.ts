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
});
