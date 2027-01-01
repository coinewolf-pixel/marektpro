import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { OpenProduct } from "./open-catalog";
import { shared } from "./shared-state";

/**
 * Что ответили внешние каталоги о незнакомых штрихкодах и чего не нашёл никто.
 * Отдельный файл рядом с открытой базой: это память о чужих данных, в базе магазинов и её копиях ей не место.
 */

export interface MissedBarcode {
  barcode: string;
  /** Сколько раз этот код искали. */
  asks: number;
  lastAt: string;
}

/** Название есть только по-русски: магазины Армении могли завести этот товар позже. */
const SHELF_AGAIN_MS = 30 * 24 * 3_600_000;
/** Товар появляется в каталогах позже, чем на полке, поэтому ненайденное спрашиваем снова. */
const ASK_AGAIN_MS = 3 * 24 * 3_600_000;
/** Увеличить, когда добавлен новый каталог: всё ненайденное спросим заново сразу. */
const CATALOGS_VERSION = 4;
const memory = shared("barcode-journal", () => ({ db: null as DatabaseSync | null, openedFor: "" }));

function journal(): DatabaseSync {
  const file = path.join(process.env.STORAGE_DIR || path.join(process.cwd(), ".storage"), "barcodes-asked.db");
  if (memory.db && memory.openedFor === file) return memory.db;
  mkdirSync(path.dirname(file), { recursive: true });
  const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new Sqlite(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS asked (barcode TEXT PRIMARY KEY, product TEXT, asks INTEGER NOT NULL DEFAULT 0, last_at TEXT NOT NULL, checked_at TEXT);
    CREATE INDEX IF NOT EXISTS asked_missing ON asked (asks DESC) WHERE product IS NULL`);
  const { user_version: seen } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (seen < CATALOGS_VERSION) {
    const columns = db.prepare("SELECT name FROM pragma_table_info('asked')").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "later")) db.exec("ALTER TABLE asked ADD COLUMN later INTEGER NOT NULL DEFAULT 0");
    db.exec(`UPDATE asked SET later = 1 WHERE product IS NULL; UPDATE asked SET checked_at = NULL WHERE product IS NULL OR json_extract(product, '$.nameHy') IS NULL; PRAGMA user_version = ${CATALOGS_VERSION}`);
  }
  memory.db?.close();
  memory.db = db;
  memory.openedFor = file;
  return db;
}

/** product: null, если спрашивали недавно и не нашли. undefined: пора спросить каталоги. */
export function recall(barcode: string, now = Date.now()): OpenProduct | null | undefined {
  const row = journal().prepare("SELECT product, checked_at AS checkedAt FROM asked WHERE barcode = ?").get(barcode) as { product: string | null; checkedAt: string | null } | undefined;
  if (row?.product) return JSON.parse(row.product) as OpenProduct;
  return row?.checkedAt && now - Date.parse(row.checkedAt) < ASK_AGAIN_MS ? null : undefined;
}

/** Ответ без армянского названия, и магазины Армении о нём давно не спрашивали. */
export function shelfDue(barcode: string, now = Date.now()): boolean {
  const row = journal().prepare("SELECT checked_at AS checkedAt FROM asked WHERE barcode = ? AND product IS NOT NULL AND json_extract(product, '$.nameHy') IS NULL").get(barcode) as { checkedAt: string | null } | undefined;
  return row !== undefined && !(row.checkedAt && now - Date.parse(row.checkedAt) < SHELF_AGAIN_MS);
}

/** checked: каталоги ответили. Если они молчали, код остаётся в списке ненайденных, а спросим в следующий раз снова. */
export function remember(barcode: string, product: OpenProduct | null, checked = true, now = new Date()): void {
  const at = now.toISOString();
  journal()
    .prepare(
      `INSERT INTO asked (barcode, product, asks, last_at, checked_at) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT (barcode) DO UPDATE SET product = excluded.product, asks = asks + 1, last_at = excluded.last_at, checked_at = coalesce(excluded.checked_at, checked_at), later = 0`
    )
    .run(barcode, product ? JSON.stringify(product) : null, at, checked ? at : null);
}

export function noteAsk(barcode: string, now = new Date()): void {
  journal().prepare("UPDATE asked SET asks = asks + 1, last_at = ? WHERE barcode = ?").run(now.toISOString(), barcode);
}

/** Каталог, который просит спрашивать редко, до этого кода ещё не дошёл. Очередь переживает перезапуск сайта. */
export function askLater(barcode: string): void {
  journal().prepare("UPDATE asked SET later = 1 WHERE barcode = ? AND product IS NULL").run(barcode);
}

export function nextLater(): string | null {
  const row = journal().prepare("SELECT barcode FROM asked WHERE later = 1 AND product IS NULL ORDER BY last_at DESC LIMIT 1").get() as { barcode: string } | undefined;
  return row?.barcode ?? null;
}

/** Ответ на отложенный вопрос. Числа запросов магазинов он не меняет. */
export function settleLater(barcode: string, product: OpenProduct | null): void {
  journal().prepare("UPDATE asked SET later = 0, product = coalesce(?, product) WHERE barcode = ?").run(product ? JSON.stringify(product) : null, barcode);
}

export function missedBarcodes(limit = 500): MissedBarcode[] {
  return journal().prepare("SELECT barcode, asks, last_at AS lastAt FROM asked WHERE product IS NULL ORDER BY asks DESC, last_at DESC LIMIT ?").all(limit) as unknown as MissedBarcode[];
}

export function askedCounts(): { found: number; missed: number } {
  const row = journal().prepare("SELECT count(product) AS found, count(*) - count(product) AS missed FROM asked").get() as { found: number; missed: number };
  return { found: row.found, missed: row.missed };
}
