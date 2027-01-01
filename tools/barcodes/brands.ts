import type { DatabaseSync } from "node:sqlite";
import { brandCandidates, brandKey } from "../../packages/shared/src/brand-words.ts";

/**
 * У каждого пятого товара графа «марка» пустая, хотя марка стоит в названии. Какие слова означают марку, видно по товарам,
 * где она указана: если почти все «Jackpot …» выпускает Jackpot, то и у остальных это марка, а «Gold» бывает у кого угодно.
 * «Nescafe Gold» с маркой Nestle слову не противоречит: Nestle в названии не стоит, это хозяин марки. Поэтому доля (share)
 * считается по товарам, где марка названа, а по всем товарам со словом хватает 60 из 100 (wide).
 * Проверка на товарах с известной маркой: tools/barcodes/README.md.
 */
const RULE = { least: 5, share: 0.9, wide: 0.6 };
/** Армянских товаров в базе мало, и марок у них немного: внутри кодов 485 хватает двух товаров. */
const ARMENIAN_RULE = { least: 2, share: 0.75, wide: 0.75 };
/**
 * Первые цифры кода это фирма. Если у неё «Натахтари» стоит хотя бы на двух товарах, то и на остальных её товарах с этим
 * словом это марка, даже когда во всём мире слово встретилось слишком редко. Слово «Gold» не подойдёт и здесь: wide.
 */
const COMPANY_RULE = { least: 2, share: 0.75, wide: 0.6 };
/** Соседи, чьи товары лежат в наших магазинах: коды 460–489, Иран 626, Турция 868–869. Всему миру не хватило бы памяти. */
const NEAR = "(gtin BETWEEN 4600000000000 AND 4899999999999 OR gtin BETWEEN 6260000000000 AND 6269999999999 OR gtin BETWEEN 8680000000000 AND 8699999999999)";
const companyOf = (gtin: number) => Math.floor(gtin / 100_000);
const ARMENIAN = "(gtin BETWEEN 4850000000000 AND 4859999999999 OR gtin BETWEEN 48500000 AND 48599999)";

interface Seen {
  total: number;
  own: number;
  /** В названии стоит другая марка, и она же указана. */
  other: number;
  brands: Map<number, number>;
}

const contains = (whole: string, part: string) => ` ${whole} `.includes(` ${part} `);

/** Заполняет пустые марки в draft и оставляет в базе таблицу brand_word: по ней сайт узнаёт марку в названиях, которые пишут магазины. */
export function fillBrands(db: DatabaseSync): { words: number; filled: number; corrected: number } {
  const keyOf = new Map<number, string>();
  const keys = new Set<string>();
  for (const row of db.prepare("SELECT id, name FROM brand").all() as Array<{ id: number; name: string }>) {
    const key = brandKey(row.name);
    keyOf.set(row.id, key);
    if (key) keys.add(key);
  }

  const world = new Map<string, Seen>();
  const armenian = new Map<string, Seen>();
  const company = new Map<string, Seen>();
  /** Сколько раз марка встретилась у фирмы: одинокая чужая марка чаще всего ошибка ввода. */
  const companyBrands = new Map<string, number>();
  const count = (stats: Map<string, Seen>, place: string, brand: number, key: string, named: boolean, word = place) => {
    let seen = stats.get(place);
    if (!seen) stats.set(place, (seen = { total: 0, own: 0, other: 0, brands: new Map() }));
    seen.total += 1;
    if (key && contains(key, word)) seen.own += 1;
    else if (named) seen.other += 1;
    if (key === word) seen.brands.set(brand, (seen.brands.get(brand) ?? 0) + 1);
  };
  for (const row of db.prepare(`SELECT gtin, name, brand, ${ARMENIAN} AS am, ${NEAR} AS near FROM draft WHERE brand IS NOT NULL`).iterate() as Iterable<{ gtin: number; name: string; brand: number; am: number; near: number }>) {
    const key = keyOf.get(row.brand) ?? "";
    if (row.near) companyBrands.set(`${companyOf(row.gtin)}:${key}`, (companyBrands.get(`${companyOf(row.gtin)}:${key}`) ?? 0) + 1);
    const words = brandCandidates(row.name);
    const named = key !== "" && words.includes(key);
    for (const word of words) {
      if (!keys.has(word)) continue;
      if (row.near) count(company, `${companyOf(row.gtin)}:${word}`, row.brand, key, named, word);
      count(world, word, row.brand, key, named);
      if (row.am) count(armenian, word, row.brand, key, named);
    }
  }

  const known = (stats: Map<string, Seen>, rule: typeof RULE): Map<string, number> => {
    const out = new Map<string, number>();
    for (const [word, { total, own, other, brands }] of stats) {
      if (own < rule.least || own / (own + other) < rule.share || own / total < rule.wide || brands.size === 0) continue;
      out.set(word, [...brands].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0]);
    }
    return out;
  };
  const everywhere = known(world, RULE);
  const ofCompany = known(company, COMPANY_RULE);
  const companyBrand = (gtin: number, word: string): number | undefined => {
    const seen = world.get(word);
    return seen && seen.own / seen.total >= COMPANY_RULE.wide ? ofCompany.get(`${companyOf(gtin)}:${word}`) : undefined;
  };
  const inArmenia = known(armenian, ARMENIAN_RULE);

  db.exec("CREATE TABLE brand_word (word TEXT NOT NULL, armenian INTEGER NOT NULL, brand INTEGER NOT NULL, PRIMARY KEY (word, armenian)) WITHOUT ROWID; BEGIN");
  const keep = db.prepare("INSERT INTO brand_word (word, armenian, brand) VALUES (?, ?, ?)");
  for (const [word, brand] of everywhere) keep.run(word, 0, brand);
  for (const [word, brand] of inArmenia) keep.run(word, 1, brand);

  const missing: Array<[gtin: number, brand: number]> = [];
  for (const row of db.prepare(`SELECT gtin, name, ${ARMENIAN} AS am, ${NEAR} AS near FROM draft WHERE brand IS NULL`).iterate() as Iterable<{ gtin: number; name: string; am: number; near: number }>) {
    for (const word of brandCandidates(row.name)) {
      const brand = (row.near ? companyBrand(row.gtin, word) : undefined) ?? (row.am ? inArmenia.get(word) : undefined) ?? everywhere.get(word);
      if (brand === undefined) continue;
      missing.push([row.gtin, brand]);
      break;
    }
  }
  const filled = missing.length;
  // «Лимонад Натахтари груша» с маркой Nanik: чужая марка одна на всю фирму, и в названии её нет
  for (const row of db.prepare(`SELECT gtin, name, brand FROM draft WHERE brand IS NOT NULL AND ${NEAR}`).iterate() as Iterable<{ gtin: number; name: string; brand: number }>) {
    const key = keyOf.get(row.brand) ?? "";
    if (!key || companyBrands.get(`${companyOf(row.gtin)}:${key}`) !== 1) continue;
    const words = brandCandidates(row.name);
    if (words.includes(key)) continue;
    const brand = words.map((word) => companyBrand(row.gtin, word)).find((found) => found !== undefined);
    if (brand !== undefined) missing.push([row.gtin, brand]);
  }
  const fill = db.prepare("UPDATE draft SET brand = ? WHERE gtin = ?");
  for (const [gtin, brand] of missing) fill.run(brand, gtin);
  db.exec("COMMIT");
  return { words: everywhere.size + inArmenia.size, filled, corrected: missing.length - filled };
}
