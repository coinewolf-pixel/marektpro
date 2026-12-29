/**
 * Собирает открытую базу штрихкодов в один файл SQLite.
 *   node tools/barcodes/build.ts <папка с источниками> <файл базы>
 * Источники и условия использования: tools/barcodes/README.md
 */
import { createReadStream, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { cleanBrand, cleanCategory, cleanName, gtinNumber, isSharedCode, nameScore, withQuantity } from "./clean.ts";

const [sources, target] = process.argv.slice(2);
if (!sources || !target) throw new Error("node tools/barcodes/build.ts <папка с источниками> <файл базы>");

export const SOURCE = { uhtt: 1, catalogApp: 2, openFacts: 3 } as const;

rmSync(target, { force: true });
const db = new DatabaseSync(target);
db.exec(`
  PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -400000; PRAGMA temp_store = MEMORY;
  CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
  CREATE TABLE category (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
  CREATE TABLE draft (gtin INTEGER PRIMARY KEY, name TEXT NOT NULL, score INTEGER NOT NULL, brand INTEGER, category INTEGER, source INTEGER NOT NULL);
`);

const put = db.prepare(`
  INSERT INTO draft (gtin, name, score, brand, category, source) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (gtin) DO UPDATE SET
    name = CASE WHEN excluded.score > draft.score THEN excluded.name ELSE draft.name END,
    source = CASE WHEN excluded.score > draft.score THEN excluded.source ELSE draft.source END,
    score = max(excluded.score, draft.score),
    brand = coalesce(draft.brand, excluded.brand),
    category = coalesce(draft.category, excluded.category)
`);

function dictionary(table: "brand" | "category") {
  const insert = db.prepare(`INSERT INTO ${table} (id, name) VALUES (?, ?)`);
  const known = new Map<string, number>();
  return (name: string): number | null => {
    if (!name) return null;
    const key = name.toLowerCase();
    let id = known.get(key);
    if (id === undefined) {
      id = known.size + 1;
      known.set(key, id);
      insert.run(id, name);
    }
    return id;
  };
}
const brandId = dictionary("brand");
const categoryId = dictionary("category");

const seen: Record<string, number> = {};
const taken: Record<string, number> = {};

function add(origin: string, source: number, row: { code: string; name: string; quantity?: string; brand: string; category: string; bonus: number }): void {
  seen[origin] = (seen[origin] ?? 0) + 1;
  const gtin = gtinNumber(row.code);
  if (gtin === null || !isSharedCode(row.code)) return;
  const category = cleanCategory(row.category);
  if (category.drop) return;
  const brand = cleanBrand(row.brand);
  // «★★★★★» без марки ничего не говорит, с маркой это «Ararat ★★★★★»
  let name = cleanName(row.name) || (brand && row.name.trim() ? cleanName(`${brand} ${row.name}`) : "");
  if (!name) return;
  if (row.quantity) name = withQuantity(name, row.quantity);
  // американские коды без раздела: складские сокращения, понять товар по ним нельзя
  if (origin === "uhtt" && row.code.trim().length === 12 && !category.leaf) return;
  // «Salt» или «Tomshake» без марки продавцу не помогут; для армянских кодов любая подсказка лучше пустого поля
  if (origin === "openFacts" && !brand && !/[а-яёա-և]/i.test(name) && !row.code.trim().startsWith("485")) return;
  put.run(gtin, name, nameScore(name, row.name.trim()) + row.bonus, brandId(brand), categoryId(category.leaf), source);
  taken[origin] = (taken[origin] ?? 0) + 1;
}

async function eachLine(file: string, handle: (line: string, index: number) => void): Promise<void> {
  const raw = createReadStream(file, { highWaterMark: 1 << 20 });
  const lines = createInterface({ input: file.endsWith(".gz") ? raw.pipe(createGunzip()) : raw, crlfDelay: Infinity });
  let index = 0;
  let pending = 0;
  db.exec("BEGIN");
  for await (const line of lines) {
    handle(line, index);
    index += 1;
    pending += 1;
    if (pending === 200_000) {
      db.exec("COMMIT; BEGIN");
      pending = 0;
    }
  }
  db.exec("COMMIT");
}

/** Universe-HTT: ID, штрихкод, название, раздел, марка через табуляцию. */
async function readUhtt(): Promise<void> {
  const dir = path.join(sources!, "uhtt", "DATA");
  const files = readdirSync(dir).filter((f) => /^uhtt_barcode_ref_\d+\.csv$/.test(f)).sort();
  if (files.length < 10) throw new Error(`Universe-HTT: мало файлов в ${dir}`);
  for (const file of files) {
    await eachLine(path.join(dir, file), (line) => {
      const c = line.split("\t");
      if (c.length < 7 || c[0] === "ID") return;
      add("uhtt", SOURCE.uhtt, { code: c[1]!, name: c[2]!, brand: c[6]!, category: c[4]!, bonus: 0 });
    });
  }
}

/** catalog.app: Id;Category;Vendor;Name;Article;Barcode. В названии бывают точки с запятой. */
async function readCatalogApp(): Promise<void> {
  await eachLine(path.join(sources!, "cat", "barcodes.csv"), (line, index) => {
    const c = line.split(";");
    if (index === 0 || c.length < 6) return;
    const name = c.slice(3, -2).join(";");
    add("catalogApp", SOURCE.catalogApp, { code: c.at(-1)!, name, brand: c[2]!, category: c[1]!, bonus: 1 });
  });
}

/** Разделы Open Food Facts записаны по-английски; переводим только однозначные. */
const FACTS_CATEGORY = new Map([
  ["Beers", "Пиво"],
  ["Wines", "Вино"],
  ["Mineral waters", "Вода минеральная"],
  ["Waters", "Вода питьевая"],
  ["Sodas", "Напитки"],
  ["Carbonated drinks", "Напитки"],
  ["Fruit juices", "Сок"],
  ["Instant coffees", "Кофе растворимый"],
  ["Ground coffees", "Кофе молотый"],
  ["Teas", "Чай"],
  ["Yogurts", "Йогурт"],
  ["Ice creams", "Мороженое"],
  ["Cheeses", "Сыр"],
  ["Cow milks", "Молоко, сливки"],
  ["Dairy butters", "Масло сливочное"],
  ["Chocolates", "Шоколад"],
  ["Chewing gum", "Жевательная резинка"],
  ["Biscuits", "Печенье"],
  ["Pastas", "Макароны"],
  ["Breads", "Хлеб"],
  ["Breakfast cereals", "Каши, хлопья, сухие завтраки"],
  ["Honeys", "Мед"],
  ["Ketchup", "Кетчуп"],
  ["Mayonnaises", "Майонез"],
  ["Olive oils", "Масло оливковое"],
  ["Sunflower oils", "Масло подсолнечное"],
  ["Cigarettes", "Сигареты"],
  ["Shampoo", "Шампунь"],
  ["Toothpaste", "Зубная паста"],
]);

/** Из перечня разделов берём самый точный из известных. */
function factsCategory(english: string): string {
  const parts = english.split(",").map((part) => part.trim());
  for (const [name, russian] of FACTS_CATEGORY) if (parts.includes(name)) return russian;
  return "";
}

async function readOpenFacts(file: string): Promise<void> {
  let at: Record<string, number> = {};
  await eachLine(file, (line, index) => {
    const c = line.split("\t");
    if (index === 0) {
      at = Object.fromEntries(c.map((name, i) => [name, i]));
      for (const need of ["code", "product_name", "quantity", "brands_en", "categories_en"]) {
        if (at[need] === undefined) throw new Error(`Open Food Facts: нет колонки ${need}`);
      }
      return;
    }
    const cell = (name: string) => c[at[name]!] ?? "";
    add("openFacts", SOURCE.openFacts, {
      code: cell("code"),
      name: cell("product_name"),
      quantity: cell("quantity"),
      brand: cell("brands_en"),
      category: factsCategory(cell("categories_en")),
      bonus: 0,
    });
  });
}

const started = Date.now();
await readUhtt();
await readCatalogApp();
for (const name of ["food", "products", "beauty", "petfood"]) {
  const file = path.join(sources, "off", `${name}.csv.gz`);
  if (!existsSync(file)) throw new Error(`Нет файла ${file}`);
  await readOpenFacts(file);
}

db.exec(`
  CREATE TABLE product (gtin INTEGER PRIMARY KEY, name TEXT NOT NULL, brand INTEGER, category INTEGER, source INTEGER NOT NULL);
  INSERT INTO product SELECT gtin, name, brand, category, source FROM draft ORDER BY gtin;
  DROP TABLE draft;
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
const count = (where: string) => (db.prepare(`SELECT count(*) AS n FROM product ${where}`).get() as { n: number }).n;
const summary = {
  builtAt: new Date().toISOString(),
  products: count(""),
  armenian: count("WHERE gtin BETWEEN 4850000000000 AND 4859999999999"),
  russian: count("WHERE gtin BETWEEN 4600000000000 AND 4699999999999"),
  withBrand: count("WHERE brand IS NOT NULL"),
  withCategory: count("WHERE category IS NOT NULL"),
};
// сломанный источник не должен подменить хорошую базу пустой
if (summary.products < 5_000_000 || summary.armenian < 3_000 || summary.russian < 1_000_000) throw new Error(`База вышла неполной: ${JSON.stringify(summary)}`);
const meta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
for (const [key, value] of Object.entries(summary)) meta.run(key, String(value));
db.exec("VACUUM");
db.close();
console.log(JSON.stringify({ ...summary, bytes: statSync(target).size, seen, taken, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
