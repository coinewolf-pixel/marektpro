import type { DatabaseSync } from "node:sqlite";
import { russianRoots } from "../../packages/shared/src/russian-root.ts";

/** Слово встретилось во многих названиях, и марка это не чаще чем в половине случаев. */
const COMMON = { least: 12, brandShare: 0.5 };

/**
 * Оставляет в базе таблицу common_word: обычные русские слова товаров. По ней сайт, переводя название на армянский, отличает
 * «печенье», которое надо перевести, от имени «Талисман», которое достаточно написать армянскими буквами.
 */
export function keepCommonWords(db: DatabaseSync): number {
  const seen = new Map<string, { total: number; brand: number }>();
  const rows = db.prepare("SELECT d.name AS name, b.name AS brand FROM draft d LEFT JOIN brand b ON b.id = d.brand").iterate() as Iterable<{ name: string; brand: string | null }>;
  for (const row of rows) {
    const roots = new Set(russianRoots(row.name));
    if (roots.size === 0) continue;
    const brand = new Set(russianRoots(row.brand ?? ""));
    for (const root of roots) {
      let word = seen.get(root);
      if (!word) seen.set(root, (word = { total: 0, brand: 0 }));
      word.total += 1;
      if (brand.has(root)) word.brand += 1;
    }
  }
  db.exec("CREATE TABLE common_word (root TEXT PRIMARY KEY) WITHOUT ROWID; BEGIN");
  const keep = db.prepare("INSERT INTO common_word (root) VALUES (?)");
  let kept = 0;
  for (const [root, { total, brand }] of seen) {
    if (total < COMMON.least || brand / total >= COMMON.brandShare) continue;
    keep.run(root);
    kept += 1;
  }
  db.exec("COMMIT");
  return kept;
}
