import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { armenianName, brandCandidates, brandKey, famousBrand, foreignWords, goodsPhrase, latinNames, russianRoot, shortArmenianName } from "@marketpro/shared";
import { dataPath } from "./data-path";
import { isOfficialAtgGoodsCode, sureForRussian } from "./classifiers";
import { releaseFile } from "./release-store";

/**
 * Открытая база штрихкодов: миллионы товаров с названием, фирмой и разделом (откуда она берётся, написано в tools/barcodes/README.md).
 * Это отдельный файл рядом с сайтом, а не таблица Postgres: ночная копия базы магазинов из-за неё не растёт,
 * а потерянный файл сайт скачивает заново сам.
 */

const RELEASE = "https://github.com/coinewolf-pixel/marektpro/releases/download/barcodes";
const HOUR = 3_600_000;
/** Столько места на диске остаётся базе магазинов: подсказки не стоят остановившейся кассы. */
const KEEP_FREE_BYTES = 2_000_000_000;

/** Номера источников задаёт tools/barcodes/build.ts. */
const SOURCES = {
  1: "uhtt",
  2: "catalog_app",
  3: "open_food_facts",
  4: "armenia",
  5: "serbia_prices",
  6: "bc_liquor",
  7: "perfumes",
  8: "french_medicines",
  9: "usda",
} as const;
/** Последние пять не лежат в файле: их сервер спрашивает по сети (barcode-online.ts). */
export type OpenCatalogSource = (typeof SOURCES)[keyof typeof SOURCES] | "kazakhstan_catalog" | "open_barcodes" | "buy_am" | "brand_am" | "barcode_list";
/** Источники без условий. У остальных своя лицензия: их названия в общую базу магазинов дословно не переписываются. */
const FREE: readonly OpenCatalogSource[] = ["uhtt", "catalog_app", "armenia"];
export const isFreeSource = (source: OpenCatalogSource): boolean => FREE.includes(source);

export interface OpenProduct {
  barcode: string;
  name: string;
  /** Готовое армянское название, если источник его знает. */
  nameHy?: string;
  /** Отдел, в котором товар лежит у источника: на армянском и русском. */
  section?: [hy: string, ru: string];
  brand: string;
  category: string;
  /** Код ԱՏԳ ԱԱ, если у всех товаров раздела он один. Иначе пусто: человек выберет по названию. */
  atgCode: string;
  source: OpenCatalogSource;
}

interface Manifest {
  file: string;
  sha256: string;
  bytes: number;
  products: number;
  builtAt: string;
}

export interface OpenCatalogStatus {
  ready: boolean;
  products: number;
  armenian: number;
  builtAt: string | null;
  bytes: number;
  loading: boolean;
  error: string | null;
}

interface State {
  db: DatabaseSync | null;
  find: StatementSync | null;
  /** Слова-марки. В базе старой сборки их нет. */
  word?: StatementSync | null;
  /** Обычные русские слова товаров. Их тоже нет в базе старой сборки. */
  common?: StatementSync | null;
  /** Код товаров марки, под которой выпускают одно и то же, и латинские слова русских названий (tools/barcodes/kinds.ts). */
  kind?: StatementSync | null;
  latin?: StatementSync | null;
  /** Товары с соседними штрихкодами. */
  near?: StatementSync | null;
  openedFor: string;
  loading: Promise<boolean> | null;
  error: string | null;
  scheduled: boolean;
}

const scope = globalThis as { __mpOpenCatalog?: State };
const state: State = (scope.__mpOpenCatalog ??= { db: null, find: null, openedFor: "", loading: null, error: null, scheduled: false });

const folder = () => process.env.STORAGE_DIR || path.join(process.cwd(), ".storage");
const dbFile = () => process.env.OPEN_CATALOG_FILE || path.join(folder(), "barcodes.db");

function sqlite(): typeof import("node:sqlite") {
  // сборщик сайта не знает этот встроенный модуль Node и не должен его искать
  return process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
}

function connection(): State | null {
  const file = dbFile();
  if (state.db && state.openedFor === file) return state;
  if (!existsSync(file)) return null;
  try {
    const db = new (sqlite().DatabaseSync)(file, { readOnly: true });
    state.find = db.prepare(
      `SELECT p.name AS name, b.name AS brand, c.name AS category, p.source AS source
       FROM product p LEFT JOIN brand b ON b.id = p.brand LEFT JOIN category c ON c.id = p.category WHERE p.gtin = ?`
    );
    const has = (table: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table));
    state.common = has("common_word") ? db.prepare("SELECT 1 FROM common_word WHERE root = ?") : null;
    state.word = has("brand_word") ? db.prepare("SELECT b.name AS name FROM brand_word w JOIN brand b ON b.id = w.brand WHERE w.word = ? AND w.armenian = ?") : null;
    state.kind = has("brand_code") ? db.prepare("SELECT code FROM brand_code WHERE brand = ?") : null;
    state.latin = has("latin_word") ? db.prepare("SELECT b.name AS name FROM latin_word w LEFT JOIN brand b ON b.id = w.brand WHERE w.word = ?") : null;
    state.near = db.prepare("SELECT p.name AS name, c.name AS category FROM product p LEFT JOIN category c ON c.id = p.category WHERE p.gtin BETWEEN ? AND ? AND p.gtin <> ? LIMIT ?");
    state.db = db;
    state.openedFor = file;
    return state;
  } catch (error) {
    state.error = (error as Error).message;
    return null;
  }
}

function disconnect(): void {
  state.db?.close();
  state.db = null;
  state.find = null;
  state.word = null;
  state.common = null;
  state.kind = null;
  state.latin = null;
  state.near = null;
  state.openedFor = "";
}

let categoryCodes: Record<string, string> | null = null;

export function atgForCategory(category: string): string {
  categoryCodes ??= (JSON.parse(readFileSync(dataPath("classifiers", "category_atg.json"), "utf8")) as { items: Record<string, string> }).items;
  const code = categoryCodes[category] ?? "";
  return code && isOfficialAtgGoodsCode(code) ? code : "";
}

/** Один и тот же товар сканер отдаёт с ведущими нулями и без них, поэтому ищем по числу. */
function gtin(barcode: string): number | null {
  const digits = barcode.trim();
  return /^\d{8}$|^\d{12,14}$/.test(digits) ? Number(digits) : null;
}

export function lookupOpenCatalog(barcode: string): OpenProduct | null {
  const code = gtin(barcode);
  if (code === null) return null;
  const find = connection()?.find;
  if (!find) return null;
  const row = find.get(code) as { name: string; brand: string | null; category: string | null; source: number } | undefined;
  if (!row) return null;
  const category = row.category ?? "";
  return { barcode: barcode.trim(), name: row.name, brand: row.brand ?? "", category, atgCode: atgForCategory(category), source: SOURCES[row.source as keyof typeof SOURCES] ?? "open_food_facts" };
}

/** Марка, названная в самом названии: «Սիգարետ Արարատ» → ARARAT. Пусто, если уверенности нет. */
export function brandInName(name: string, barcode = ""): string {
  const word = connection()?.word;
  if (!word) return famousBrand(name, () => sureForRussian(name));
  const armenian = /^485(\d{5}|\d{10})$/.test(barcode.trim());
  for (const candidate of brandCandidates(name)) {
    const row = ((armenian ? word.get(candidate, 1) : undefined) ?? word.get(candidate, 0)) as { name: string } | undefined;
    if (row) return row.name;
  }
  return famousBrand(name, () => sureForRussian(name));
}

const capital = (word: string) => (/\p{Lu}/u.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1));
/** «Практик огурчики»: имя стоит первым, с большой буквы, и это не определение («Домашний»). */
const LEADING = /^["«]?(\p{Lu}[а-яё]{3,})["»]?\s+([а-яё]{3,})/u;
const DESCRIBES = /(ый|ий|ой|ая|яя|ое|ее|ые|ие|ого|его|ых|их|ов|ин)$/;

/**
 * Марка, которой нет ни в одной графе, но которая видна в самом названии: единственное незнакомое латинское слово («Щетка crmix 2892»)
 * или незнакомое слово перед товаром. Это догадка: её видит человек в карточке, а в общую базу она сама не попадает.
 * На товарах с известной маркой совпадает 9 раз из 10, в остальных это имя линейки.
 */
export function guessBrand(name: string): string {
  const live = connection();
  const names = latinNames(name);
  if (live?.latin && names.length === 1) {
    const word = names[0]!;
    const seen = live.latin.get(word.toLowerCase()) as { name: string | null } | undefined;
    const ordinary = foreignWords(word).words.length === 0 || goodsPhrase(word, () => true) !== null;
    return ordinary ? "" : seen ? (seen.name ?? "") : capital(word);
  }
  const lead = names.length === 0 && live?.common ? LEADING.exec(name) : null;
  if (!lead) return "";
  const [, word = "", next = ""] = lead;
  const ordinary = DESCRIBES.test(word.toLowerCase()) || live!.common!.get(russianRoot(word)) !== undefined || shortArmenianName(word) !== null;
  return !ordinary && shortArmenianName(next) ? word : "";
}

/** Столько соседних товаров хватает, чтобы увидеть, чем занята фирма. */
const NEIGHBOURS = 60;

/**
 * Что ещё выпускает эта фирма: коды ԱՏԳ товаров с тем же началом штрихкода, частые первыми. Это подсказка для товара, о котором
 * больше ничего не известно: «Sahar sun(shyn)» стоит рядом с молоком. Верный код среди трёх первых в 85 случаях из 100, поэтому выбирает человек.
 */
export function neighbourCodes(barcode: string): string[] {
  const code = gtin(barcode);
  const near = code !== null && barcode.trim().length >= 12 ? connection()?.near : null;
  if (!near || code === null) return [];
  const start = Math.floor(code / 10_000) * 10_000;
  const seen = new Map<string, number>();
  for (const row of near.all(start, start + 9_999, code, NEIGHBOURS) as Array<{ name: string; category: string | null }>) {
    const found = atgForCategory(row.category ?? "") || sureForRussian(row.name, row.category ?? "");
    if (found) seen.set(found, (seen.get(found) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([found]) => found);
}

/** Код ԱՏԳ марки, у которой весь товар одного вида: «Fructis» это 3305. Пусто, если под маркой продают разное. */
export function atgForBrand(brand: string): string {
  const key = brandKey(brand);
  const row = key ? (connection()?.kind?.get(key) as { code: string } | undefined) : undefined;
  return row && isOfficialAtgGoodsCode(row.code) ? row.code : "";
}

/** Русское название по-армянски, понятое целиком, или null. */
export function wholeInArmenian(name: string, brand = ""): string | null {
  const common = connection()?.common;
  return armenianName(name, brand, (root) => !common || common.get(root) !== undefined);
}

/** Русское название по-армянски: целиком, а если понятно не всё, то сам товар, марка и вес. Непонятное остаётся как есть. */
export const inArmenian = (name: string, brand = ""): string => wholeInArmenian(name, brand) ?? shortArmenianName(name, brand) ?? name;

export function openCatalogStatus(): OpenCatalogStatus {
  const live = connection();
  const meta = new Map<string, string>();
  if (live?.db) for (const row of live.db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>) meta.set(row.key, row.value);
  return {
    ready: Boolean(live),
    products: Number(meta.get("products") ?? 0),
    armenian: Number(meta.get("armenian") ?? 0),
    builtAt: meta.get("builtAt") ?? null,
    bytes: live ? statSync(dbFile()).size : 0,
    loading: state.loading !== null,
    error: state.error,
  };
}

/** Базу кладёт рядом с сайтом сборка на GitHub. По сети её берут только там, где этого ещё не было. */
async function newest(base: string | undefined): Promise<{ manifest: Manifest; open: () => Promise<Readable> } | null> {
  const [described, packed] = [releaseFile("barcodes.json"), releaseFile("barcodes.db.gz")];
  if (!base && described && packed) {
    return { manifest: JSON.parse(readFileSync(described.path, "utf8")) as Manifest, open: async () => createReadStream(packed.path) };
  }
  const from = base ?? RELEASE;
  const answer = await fetch(`${from}/barcodes.json`, { signal: AbortSignal.timeout(30_000) });
  // сборки ещё не было: это не поломка
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error(`barcodes.json HTTP ${answer.status}`);
  const manifest = (await answer.json()) as Manifest;
  return {
    manifest,
    open: async () => {
      const res = await fetch(`${from}/${path.basename(manifest.file)}`, { signal: AbortSignal.timeout(HOUR) });
      if (!res.ok || !res.body) throw new Error(`barcodes HTTP ${res.status}`);
      return Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
    },
  };
}

async function download(base: string | undefined): Promise<boolean> {
  const found = await newest(base);
  if (!found) return false;
  const { manifest } = found;
  const have = connection() ? openCatalogStatus().builtAt : null;
  if (have && have >= manifest.builtAt) return false;

  const target = dbFile();
  const draft = `${target}.part`;
  mkdirSync(path.dirname(target), { recursive: true });
  rmSync(draft, { force: true });
  const disk = statfsSync(path.dirname(target));
  if (disk.bavail * disk.bsize < manifest.bytes + KEEP_FREE_BYTES) throw new Error("not enough disk space");
  try {
    const packed = await found.open();
    const hash = createHash("sha256");
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(packed, createGunzip(), measure, createWriteStream(draft));
    if (hash.digest("hex") !== manifest.sha256) throw new Error("barcodes checksum mismatch");
    // старая база работает до этой строки, а новая открывается первым же запросом
    disconnect();
    renameSync(draft, target);
    return true;
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Скачивает новую базу, если она вышла. Второй вызов во время загрузки ждёт первый. */
export function refreshOpenCatalog(base = process.env.OPEN_CATALOG_URL || undefined): Promise<boolean> {
  state.loading ??= download(base)
    .then((changed) => {
      state.error = null;
      return changed;
    })
    .catch((error: Error) => {
      state.error = error.message;
      throw error;
    })
    .finally(() => {
      state.loading = null;
    });
  return state.loading;
}

export function startOpenCatalogSchedule(): void {
  if (state.scheduled) return;
  state.scheduled = true;
  const tick = () =>
    void refreshOpenCatalog()
      .catch((error: Error) => console.error("open barcode base not updated:", error.message))
      // с новой базой в записях магазинов находится то, чего раньше не знали
      .then(() => import("./catalog-check").then(({ repairSharedCatalog }) => repairSharedCatalog()))
      .catch((error: Error) => console.error("shared catalog not checked:", error.message));
  setTimeout(tick, 20_000).unref();
  setInterval(tick, 6 * HOUR).unref();
}
