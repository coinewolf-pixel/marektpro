import type { DatabaseSync } from "node:sqlite";
import { brandCandidates, brandKey } from "../../packages/shared/src/brand-words.ts";

/**
 * У каждого пятого товара графа «марка» пустая, хотя марка стоит в названии. Какие слова означают марку, видно по товарам,
 * где она указана: если почти все «Jackpot …» выпускает Jackpot, то и у остальных это марка, а «Gold» бывает у кого угодно.
 * Проверено на товарах с известной маркой: верно 98,8 из 100.
 */
const RULE = { least: 5, share: 0.9 };
/** Армянских товаров в базе мало, и марок у них немного: внутри кодов 485 хватает двух товаров. */
const ARMENIAN_RULE = { least: 2, share: 0.75 };
const ARMENIAN = "(gtin BETWEEN 4850000000000 AND 4859999999999 OR gtin BETWEEN 48500000 AND 48599999)";

interface Seen {
  total: number;
  own: number;
  brands: Map<number, number>;
}

const contains = (whole: string, part: string) => ` ${whole} `.includes(` ${part} `);

/** Заполняет пустые марки в draft и оставляет в базе таблицу brand_word: по ней сайт узнаёт марку в названиях, которые пишут магазины. */
export function fillBrands(db: DatabaseSync): { words: number; filled: number } {
  const keyOf = new Map<number, string>();
  const keys = new Set<string>();
  for (const row of db.prepare("SELECT id, name FROM brand").all() as Array<{ id: number; name: string }>) {
    const key = brandKey(row.name);
    keyOf.set(row.id, key);
    if (key) keys.add(key);
  }

  const world = new Map<string, Seen>();
  const armenian = new Map<string, Seen>();
  const count = (stats: Map<string, Seen>, word: string, brand: number, key: string) => {
    let seen = stats.get(word);
    if (!seen) stats.set(word, (seen = { total: 0, own: 0, brands: new Map() }));
    seen.total += 1;
    if (key && contains(key, word)) seen.own += 1;
    if (key === word) seen.brands.set(brand, (seen.brands.get(brand) ?? 0) + 1);
  };
  for (const row of db.prepare(`SELECT name, brand, ${ARMENIAN} AS am FROM draft WHERE brand IS NOT NULL`).iterate() as Iterable<{ name: string; brand: number; am: number }>) {
    const key = keyOf.get(row.brand) ?? "";
    for (const word of brandCandidates(row.name)) {
      if (!keys.has(word)) continue;
      count(world, word, row.brand, key);
      if (row.am) count(armenian, word, row.brand, key);
    }
  }

  const known = (stats: Map<string, Seen>, rule: typeof RULE): Map<string, number> => {
    const out = new Map<string, number>();
    for (const [word, { total, own, brands }] of stats) {
      if (own < rule.least || own / total < rule.share || brands.size === 0) continue;
      out.set(word, [...brands].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0]);
    }
    return out;
  };
  const everywhere = known(world, RULE);
  const inArmenia = known(armenian, ARMENIAN_RULE);

  db.exec("CREATE TABLE brand_word (word TEXT NOT NULL, armenian INTEGER NOT NULL, brand INTEGER NOT NULL, PRIMARY KEY (word, armenian)) WITHOUT ROWID; BEGIN");
  const keep = db.prepare("INSERT INTO brand_word (word, armenian, brand) VALUES (?, ?, ?)");
  for (const [word, brand] of everywhere) keep.run(word, 0, brand);
  for (const [word, brand] of inArmenia) keep.run(word, 1, brand);

  const missing: Array<[gtin: number, brand: number]> = [];
  for (const row of db.prepare(`SELECT gtin, name, ${ARMENIAN} AS am FROM draft WHERE brand IS NULL`).iterate() as Iterable<{ gtin: number; name: string; am: number }>) {
    for (const word of brandCandidates(row.name)) {
      const brand = (row.am ? inArmenia.get(word) : undefined) ?? everywhere.get(word);
      if (brand === undefined) continue;
      missing.push([row.gtin, brand]);
      break;
    }
  }
  const fill = db.prepare("UPDATE draft SET brand = ? WHERE gtin = ?");
  for (const [gtin, brand] of missing) fill.run(brand, gtin);
  db.exec("COMMIT");
  return { words: everywhere.size + inArmenia.size, filled: missing.length };
}
