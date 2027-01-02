import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { brandKey, latinNames } from "@marketpro/shared";
import { sureForRussian } from "../../apps/cloud/src/lib/classifiers";
import { atgForCategory } from "../../apps/cloud/src/lib/open-catalog";

/**
 * Второй шаг сборки: чему можно научиться у готовой базы. Запускается после build.ts и добавляет в неё две таблицы.
 *   npx tsx tools/barcodes/kinds.ts barcodes.db
 */

/**
 * Марка, под которой выпускают одно и то же: у «Fructis» все понятные товары это средства для волос, значит и «Фруктис стойкий цвет» тоже.
 * Код берётся у товаров, где он известен по разделу или названию; таких должно быть хотя бы пять и треть всех.
 */
const KIND_RULE = { least: 5, share: 0.95, known: 0.3 };
/** Товаров марки хватает и сорока: у Nivea их тысячи, а ответ будет тот же. */
const LOOK_AT = 40;
/** Латинское слово в русском названии это марка, если хотя бы у половины товаров с ним она и указана. */
const LATIN_SHARE = 0.5;

export function learnKinds(db: DatabaseSync): number {
  const stats = new Map<string, Map<string, number>>();
  const looked = new Map<string, number>();
  const keys = new Map<number, string>();
  for (const row of db.prepare("SELECT id, name FROM brand").all() as Array<{ id: number; name: string }>) keys.set(row.id, brandKey(row.name));
  const rows = db.prepare("SELECT p.name AS name, p.brand AS brand, c.name AS category FROM product p LEFT JOIN category c ON c.id = p.category WHERE p.brand IS NOT NULL");
  for (const row of rows.iterate() as Iterable<{ name: string; brand: number; category: string | null }>) {
    const key = keys.get(row.brand);
    const seen = key ? (looked.get(key) ?? 0) : LOOK_AT;
    if (!key || seen >= LOOK_AT) continue;
    looked.set(key, seen + 1);
    const category = row.category ?? "";
    const code = atgForCategory(category) || sureForRussian(row.name, category);
    if (!code) continue;
    let codes = stats.get(key);
    if (!codes) stats.set(key, (codes = new Map()));
    codes.set(code, (codes.get(code) ?? 0) + 1);
  }
  db.exec("DROP TABLE IF EXISTS brand_code; CREATE TABLE brand_code (brand TEXT PRIMARY KEY, code TEXT NOT NULL) WITHOUT ROWID; BEGIN");
  const keep = db.prepare("INSERT INTO brand_code (brand, code) VALUES (?, ?)");
  let kept = 0;
  for (const [key, codes] of stats) {
    const known = [...codes.values()].reduce((sum, n) => sum + n, 0);
    const [code, most] = [...codes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    if (known < KIND_RULE.least || most / known < KIND_RULE.share || known / looked.get(key)! < KIND_RULE.known) continue;
    keep.run(key, code);
    kept += 1;
  }
  db.exec("COMMIT");
  return kept;
}

/** Латинские слова русских названий и их марка. Без марки остаются обычные слова («classic», «plus»): по ним сайт марку не назовёт. */
export function learnLatin(db: DatabaseSync): number {
  const seen = new Map<string, { total: number; brands: Map<number, number> }>();
  const rows = db.prepare("SELECT p.name AS name, p.brand AS id, b.name AS brand FROM product p JOIN brand b ON b.id = p.brand WHERE p.source IN (1, 2, 4)");
  for (const row of rows.iterate() as Iterable<{ name: string; id: number; brand: string }>) {
    const words = latinNames(row.name);
    if (words.length === 0) continue;
    const key = ` ${brandKey(row.brand)} `;
    for (const word of words.map((w) => w.toLowerCase())) {
      let stat = seen.get(word);
      if (!stat) seen.set(word, (stat = { total: 0, brands: new Map() }));
      stat.total += 1;
      if (key.includes(` ${word} `)) stat.brands.set(row.id, (stat.brands.get(row.id) ?? 0) + 1);
    }
  }
  db.exec("DROP TABLE IF EXISTS latin_word; CREATE TABLE latin_word (word TEXT PRIMARY KEY, brand INTEGER) WITHOUT ROWID; BEGIN");
  const keep = db.prepare("INSERT INTO latin_word (word, brand) VALUES (?, ?)");
  for (const [word, { total, brands }] of seen) {
    const named = [...brands.values()].reduce((sum, n) => sum + n, 0);
    const best = [...brands].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    keep.run(word, best && named / total >= LATIN_SHARE ? best[0] : null);
  }
  db.exec("COMMIT");
  return seen.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) throw new Error("Укажите файл базы: npx tsx tools/barcodes/kinds.ts barcodes.db");
  const db = new DatabaseSync(file);
  const started = Date.now();
  const kinds = learnKinds(db);
  const words = learnLatin(db);
  // пустая таблица значит, что сломалось чтение, а не что марок нет
  if (kinds < 5_000 || words < 10_000) throw new Error(`Выучено слишком мало: марок ${kinds}, слов ${words}`);
  db.exec("VACUUM");
  db.close();
  console.log(JSON.stringify({ kinds, words, seconds: Math.round((Date.now() - started) / 1000) }));
}
