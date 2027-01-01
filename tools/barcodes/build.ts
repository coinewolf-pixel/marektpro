/**
 * Собирает открытую базу штрихкодов в один файл SQLite.
 *   node tools/barcodes/build.ts <папка с источниками> <файл базы>
 * Источники и условия использования: tools/barcodes/README.md
 */
import { createReadStream, existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createGunzip } from "node:zlib";
import { fillBrands } from "./brands.ts";
import { keepCommonWords } from "./words.ts";
import {
  calmCase,
  categoryFromName,
  cleanBrand,
  cleanCategory,
  cleanName,
  gtinNumber,
  isSharedCode,
  liquorCategory,
  nameScore,
  serbianBrand,
  serbianCategory,
  withQuantity,
} from "./clean.ts";
import { eachRecord, splitCsv } from "./csv.ts";

const [sources, target] = process.argv.slice(2);
if (!sources || !target) throw new Error("node tools/barcodes/build.ts <папка с источниками> <файл базы>");

export const SOURCE = { uhtt: 1, catalogApp: 2, openFacts: 3, armenia: 4, serbia: 5, liquor: 6, perfume: 7, medicine: 8, usda: 9 } as const;

/** Источники на чужих языках только добавляют новые товары: понятное название из первых трёх они не заменяют. */
const ONLY_NEW = -20;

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
  const id = (name: string): number | null => {
    if (!name) return null;
    const key = name.toLowerCase();
    let number = known.get(key);
    if (number === undefined) {
      number = known.size + 1;
      known.set(key, number);
      insert.run(number, name);
    }
    return number;
  };
  return Object.assign(id, { has: (name: string) => known.has(name.toLowerCase()) });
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
  // короткие коды 485… это армянские сигареты; в Open Food Facts под ними лежат внутренние номера чужих магазинов
  if (origin === "openFacts" && /^485\d{5}$/.test(row.code.trim()) && !/cigar|tobacco/i.test(name)) return;
  put.run(gtin, name, nameScore(name, row.name.trim()) + row.bonus, brandId(brand), categoryId(category.leaf || categoryFromName(name)), source);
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

const rows = async (work: () => Promise<void>): Promise<void> => {
  db.exec("BEGIN");
  await work();
  db.exec("COMMIT");
};

/** Товары Армении, которых нет в больших базах. Каждый код найден на открытой странице, адрес записан рядом. */
async function readArmenia(): Promise<void> {
  await rows(() =>
    eachRecord(new URL("./armenia.csv", import.meta.url).pathname, ["barcode", "name", "brand", "category", "source"], (cell) =>
      add("armenia", SOURCE.armenia, { code: cell("barcode"), name: cell("name"), brand: cell("brand"), category: cell("category"), bonus: 5 })
    )
  );
}

/** Файлы разных сетей названы и размечены по одному стандарту, но колонки и кодировка бывают свои. */
function readSerbia(): void {
  const dir = path.join(sources!, "rs");
  const columns = {
    code: /^(barkod|баркод|eancode)/i,
    name: /^(naziv[ _]proizvoda|назив производа|artikal)$/i,
    brand: /^(robna|робна)/i,
    section: /^(naziv[ _]kategorije|назив категорије)$/i,
  };
  const files = readdirSync(dir).filter((f) => f.endsWith(".csv"));
  for (const file of files) {
    const bytes = readFileSync(path.join(dir, file));
    let text = new TextDecoder("utf-8").decode(bytes);
    if (text.includes("\ufffd")) text = new TextDecoder("windows-1250").decode(bytes);
    const lines = text.split(/\r?\n/);
    const head = lines[0]!.replace(/^\ufeff/, "");
    const delimiter = head.includes(";") ? ";" : ",";
    const names = (splitCsv(head, delimiter) ?? []).map((name) => name.trim());
    const at = Object.fromEntries(Object.entries(columns).map(([key, name]) => [key, names.findIndex((n) => name.test(n))])) as Record<keyof typeof columns, number>;
    if (at.code < 0 || at.name < 0) continue;
    const known = new Set<string>();
    db.exec("BEGIN");
    for (const line of lines.slice(1)) {
      const c = splitCsv(line, delimiter) ?? line.split(delimiter);
      const section = c[at.section] ?? "";
      if (/^(knjige|књиге)$/i.test(section.trim())) continue;
      for (const code of (c[at.code] ?? "").split(/[,; ]+/)) {
        if (!code || known.has(code)) continue;
        known.add(code);
        const name = calmCase((c[at.name] ?? "").trim());
        add("serbia", SOURCE.serbia, { code, name, brand: serbianBrand(c[at.brand] ?? "", name, brandId.has), category: serbianCategory(section, name), bonus: ONLY_NEW });
      }
    }
    db.exec("COMMIT");
  }
}

async function readLiquor(): Promise<void> {
  const need = ["ITEM_CATEGORY_NAME", "ITEM_CLASS_NAME", "PRODUCT_LONG_NAME", "PRODUCT_BASE_UPC_NO", "PRODUCT_LITRES_PER_CONTAINER"];
  await rows(() =>
    eachRecord(path.join(sources!, "bc", "liquor.csv"), need, (cell) => {
      const digits = cell("PRODUCT_BASE_UPC_NO").trim();
      add("liquor", SOURCE.liquor, {
        code: digits.length === 11 ? `0${digits}` : digits,
        name: calmCase(cell("PRODUCT_LONG_NAME").trim()),
        quantity: `${cell("PRODUCT_LITRES_PER_CONTAINER")} l`,
        brand: "",
        category: liquorCategory(`${cell("ITEM_CATEGORY_NAME") === "General Merchandise" ? "De-Alcoholized " : ""}${cell("ITEM_CLASS_NAME")}`),
        bonus: ONLY_NEW,
      });
    })
  );
}

const PERFUME_KIND: Record<string, [string, string]> = {
  "eau-de-parfum": ["eau de parfum", "Парфюмерная вода"],
  "eau-de-toilette": ["eau de toilette", "Туалетная вода"],
  "eau-de-cologne": ["eau de cologne", "Одеколон"],
  cologne: ["cologne", "Одеколон"],
  parfum: ["parfum", "Духи"],
  extrait: ["extrait de parfum", "Духи"],
};

async function readPerfumes(): Promise<void> {
  const known = new Map<string, { name: string; house: string; kind: string }>();
  await eachRecord(path.join(sources!, "perfume", "perfumes.csv.gz"), ["id", "name", "house", "concentration"], (cell) => {
    known.set(cell("id"), { name: cell("name").trim(), house: cell("house").trim(), kind: cell("concentration") });
  });
  await rows(() =>
    eachRecord(path.join(sources!, "perfume", "gtins.csv"), ["gtin", "perfume_id", "quarantined", "other_product"], (cell) => {
      const perfume = known.get(cell("perfume_id"));
      if (!perfume || cell("quarantined") !== "False" || cell("other_product")) return;
      const [words, category] = PERFUME_KIND[perfume.kind] ?? ["", ""];
      const full = perfume.name.toLowerCase().includes(perfume.house.toLowerCase()) ? perfume.name : `${perfume.house} ${perfume.name}`;
      const name = !words || full.toLowerCase().includes(words) ? full : `${full} ${words}`;
      add("perfume", SOURCE.perfume, { code: cell("gtin"), name: calmCase(name), brand: perfume.house, category, bonus: ONLY_NEW });
    })
  );
}

/** Французский реестр лекарств: CIS_bdpm (название) и CIS_CIP_bdpm (упаковка и её штрихкод CIP13), latin1, табуляция. */
function readMedicines(): void {
  const table = (file: string) =>
    new TextDecoder("windows-1252").decode(readFileSync(path.join(sources!, "med", file))).split(/\r?\n/).map((line) => line.split("\t"));
  const names = new Map(table("CIS_bdpm.txt").map((c) => [c[0]!, (c[1] ?? "").trim()]));
  db.exec("BEGIN");
  for (const c of table("CIS_CIP_bdpm.txt")) {
    const name = names.get(c[0]!);
    if (!name || !c[6]) continue;
    const pack = /\bde (\d+) (comprimé|gélule|sachet|ampoule|capsule|suppositoire|dose|pastille)/i.exec(c[2] ?? "");
    add("medicine", SOURCE.medicine, { code: c[6], name: pack ? `${name}, ${pack[1]} ${pack[2]}s` : name, brand: "", category: "Лекарственные средства", bonus: ONLY_NEW });
  }
  db.exec("COMMIT");
}

/** Каталог упакованных продуктов США. У товара много версий, нужна последняя. */
async function readUsda(): Promise<void> {
  const last = new Map<number, { id: number; code: string; brand: string }>();
  await eachRecord(path.join(sources!, "usda", "branded_food.csv"), ["fdc_id", "brand_owner", "brand_name", "gtin_upc"], (cell) => {
    const digits = cell("gtin_upc").trim();
    const code = digits.length === 11 ? `0${digits}` : digits;
    const gtin = gtinNumber(code);
    const id = Number(cell("fdc_id"));
    if (gtin !== null && id > (last.get(gtin)?.id ?? 0)) last.set(gtin, { id, code, brand: cell("brand_name") });
  });
  const wanted = new Map([...last.values()].map((food) => [food.id, food]));
  await rows(() =>
    eachRecord(path.join(sources!, "usda", "food.csv"), ["fdc_id", "description"], (cell) => {
      const food = wanted.get(Number(cell("fdc_id")));
      if (!food) return;
      const brand = calmCase(food.brand.trim());
      const text = calmCase(cell("description").trim());
      const name = brand && !text.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${text}` : text;
      add("usda", SOURCE.usda, { code: food.code, name, brand, category: "", bonus: ONLY_NEW });
    })
  );
}

const started = Date.now();
await readUhtt();
await readCatalogApp();
for (const name of ["food", "products", "beauty", "petfood"]) {
  const file = path.join(sources, "off", `${name}.csv.gz`);
  if (!existsSync(file)) throw new Error(`Нет файла ${file}`);
  await readOpenFacts(file);
}
await readArmenia();
readSerbia();
await readLiquor();
await readPerfumes();
readMedicines();
await readUsda();
for (const [origin, least] of Object.entries({ serbia: 150_000, liquor: 5_000, perfume: 10_000, medicine: 15_000, usda: 300_000 })) {
  if ((taken[origin] ?? 0) < least) throw new Error(`${origin}: взято ${taken[origin] ?? 0}, должно быть не меньше ${least}`);
}

const brands = fillBrands(db);
const commonWords = keepCommonWords(db);
if (commonWords < 15_000) throw new Error(`Обычных слов вышло ${commonWords}, должно быть не меньше 15000`);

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
  tobacco: count("WHERE category IN (SELECT id FROM category WHERE name IN ('Сигареты', 'Сигариллы', 'Сигары', 'Табак'))"),
  alcohol: count("WHERE category IN (SELECT id FROM category WHERE name IN ('Вино', 'Вино игристое', 'Вермут', 'Пиво', 'Водка', 'Коньяк', 'Виски', 'Ликер', 'Ром', 'Текила', 'Джин') OR name LIKE 'Вина %')"),
  withBrand: count("WHERE brand IS NOT NULL"),
  withCategory: count("WHERE category IS NOT NULL"),
};
// сломанный источник не должен подменить хорошую базу пустой
if (summary.products < 5_000_000 || summary.armenian < 3_000 || summary.russian < 1_000_000) throw new Error(`База вышла неполной: ${JSON.stringify(summary)}`);
const meta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
for (const [key, value] of Object.entries(summary)) meta.run(key, String(value));
db.exec("VACUUM");
db.close();
console.log(JSON.stringify({ ...summary, bytes: statSync(target).size, brands, commonWords, seen, taken, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
