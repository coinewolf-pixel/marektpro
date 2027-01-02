import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as lookup } from "../../app/api/catalog/lookup/route";
import { GET as openStatus } from "../../app/api/admin/catalog/open/route";
import { isOfficialAtgGoodsCode } from "../classifiers";
import { dataPath } from "../data-path";
import { getStore, listProducts, pullCatalog, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { listMasterCatalog, openToPublicItem, upsertMasterCatalogItem } from "../master-catalog";
import { repairSharedCatalog } from "../catalog-check";
import { atgForCategory, brandInName, inArmenian, lookupOpenCatalog, openCatalogStatus, refreshOpenCatalog } from "../open-catalog";
import { mapTable, readDelimited } from "../product-import";
import { emptyDatabase } from "../types";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

type Row = [gtin: number, name: string, brand: string | null, category: string | null, source: number];
const COGNAC = "4850001001065";
const JUICE = "4850009740010";
const FACTS = "4850001117575";
const CIGARETTES = "48507936";
const UNKNOWN = "48517867";
const ROWS: Row[] = [
  [Number(COGNAC), "Коньяк Ararat 5 лет 700 мл", "ARARAT", "Коньяк", 1],
  [Number(JUICE), "Сок Арарат апельсин 1 л", "Арарат соки", "Сок", 1],
  [Number(FACTS), "Томатный соус Базилико", "YAN", null, 3],
  [Number("0097421441000"), "Alm Fudge", "SF", "Конфеты", 1],
];

function build(file: string, rows: Row[], builtAt: string): void {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE category (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE product (gtin INTEGER PRIMARY KEY, name TEXT, brand INTEGER, category INTEGER, source INTEGER); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)`);
  const id = (table: string, name: string | null) => {
    if (!name) return null;
    const known = db.prepare(`SELECT id FROM ${table} WHERE name = ?`).get(name) as { id: number } | undefined;
    return known?.id ?? Number(db.prepare(`INSERT INTO ${table} (name) VALUES (?)`).run(name).lastInsertRowid);
  };
  for (const [gtin, name, brand, category, source] of rows) {
    db.prepare("INSERT INTO product VALUES (?, ?, ?, ?, ?)").run(gtin, name, id("brand", brand), id("category", category), source);
  }
  for (const [key, value] of [["builtAt", builtAt], ["products", String(rows.length)], ["armenian", "3"]]) db.prepare("INSERT INTO meta VALUES (?, ?)").run(key!, value!);
  db.close();
}

let dir = "";
let server: Server | null = null;

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  dir = mkdtempSync(path.join(os.tmpdir(), "mp-open-"));
  vi.stubEnv("STORAGE_DIR", dir);
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => {
  vi.unstubAllEnvs();
  server?.close();
  server = null;
});

const install = (rows = ROWS) => build(path.join(dir, "barcodes.db"), rows, "2026-12-01T00:00:00.000Z");
const shop = async () => {
  const { storeId } = await registerStore({ storeName: "Shop", ownerName: "Owner", email: "shop@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
  return { store: (await getStore(storeId))! };
};
const ask = async (barcode: string, token?: string) => {
  const res = await lookup(new Request(`https://shop.test/api/catalog/lookup?barcode=${barcode}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  return { status: res.status, body: (await res.json()) as { item?: Record<string, unknown> | null } };
};

describe("поиск в открытой базе", () => {
  it("находит товар по коду, с ведущими нулями и без них, и не падает без файла", () => {
    expect(lookupOpenCatalog(COGNAC)).toBeNull();
    expect(openCatalogStatus()).toMatchObject({ ready: false, products: 0 });
    install();
    expect(lookupOpenCatalog(COGNAC)).toEqual({ barcode: COGNAC, name: "Коньяк Ararat 5 лет 700 мл", brand: "ARARAT", category: "Коньяк", atgCode: "2208", source: "uhtt" });
    expect(lookupOpenCatalog("097421441000")?.name).toBe("Alm Fudge");
    expect(lookupOpenCatalog("0097421441000")?.name).toBe("Alm Fudge");
    expect(lookupOpenCatalog("5449000000996")).toBeNull();
    expect(lookupOpenCatalog("' OR 1=1")).toBeNull();
    expect(openCatalogStatus()).toMatchObject({ ready: true, products: 4, armenian: 3 });
  });

  it("код ԱՏԳ подставляет только там, где у раздела он один", () => {
    expect(atgForCategory("Сок")).toBe("2009");
    expect(atgForCategory("Конфеты")).toBe("");
    const { items } = JSON.parse(readFileSync(dataPath("classifiers", "category_atg.json"), "utf8")) as { items: Record<string, string> };
    for (const [category, code] of Object.entries(items)) expect(isOfficialAtgGoodsCode(code), category).toBe(true);
  });
});

describe("карточка товара по штрихкоду", () => {
  it("отвечает кассе по её ключу, а чужим нет", async () => {
    install();
    const { store } = await shop();
    expect((await ask(COGNAC)).status).toBe(401);
    expect((await ask(COGNAC, "wrong")).status).toBe(401);
    const found = await ask(COGNAC, store.syncToken);
    expect(found.status).toBe(200);
    expect(found.body.item).toMatchObject({ barcode: COGNAC, nameHy: "Կոնյակ Ararat 5 տարի 700 մլ", nameRu: "Коньяк Ararat 5 лет 700 мл", brand: "ARARAT", atgCode: "2208", source: "uhtt" });
    expect((await ask("5449000000996", store.syncToken)).body.item).toBeNull();
  });

  it("фирма сохраняется, доходит до кассы и до других магазинов, а название магазина важнее открытой базы", async () => {
    install();
    const { store } = await shop();
    await upsertProduct(store.id, { sku: "1", nameHy: "Կոնյակ Արարատ 5 տարի", nameRu: "Коньяк Арарат 5 лет", adgCode: "2208", salePriceAmd: 9000, barcodes: [COGNAC], brand: "  Арарат   завод " });
    expect((await listProducts(store.id))[0]!.brand).toBe("Арарат завод");
    const pull = await pullCatalog(store.id);
    expect(pull.products[0]!.brand).toBe("Арарат завод");
    expect(pull.masterCatalog.find((item) => item.barcode === COGNAC)?.brand).toBe("Арарат завод");
    expect((await ask(COGNAC, store.syncToken)).body.item).toMatchObject({ nameHy: "Կոնյակ Արարատ 5 տարի", source: "shops" });
    // правка без фирмы (старая касса её не знает) фирму не стирает
    await upsertProduct(store.id, { sku: "1", nameHy: "Կոնյակ", nameRu: "Коньяк", adgCode: "2208", barcodes: [COGNAC] });
    expect((await listProducts(store.id))[0]!.brand).toBe("Арарат завод");
  });

  it("дословное название из Open Food Facts в общую базу магазинов не переписывается", async () => {
    install();
    const { store } = await shop();
    const save = (sku: string, nameHy: string, barcode: string) => upsertProduct(store.id, { sku, nameHy, nameRu: nameHy, adgCode: "2103", salePriceAmd: 900, barcodes: [barcode] });
    for (const name of ["Томатный соус Базилико", "Տոմատի սոուս ռեհան"]) {
      await save("1", name, FACTS);
      expect((await listMasterCatalog()).some((item) => item.barcode === FACTS)).toBe(false);
    }
    await save("1", "Томатный соус Ян с базиликом", FACTS);
    expect((await listMasterCatalog()).some((item) => item.barcode === FACTS)).toBe(true);
  });

  it("чужая ошибка до другого магазина не доходит: код исправляется, фирма и название дополняются", async () => {
    install([...ROWS, [Number(CIGARETTES), "Сигареты Ararat Exclusive 115 мм", "ARARAT", "Сигареты", 4]]);
    const { store } = await shop();
    // так запись и лежала в общей базе: сигареты с кодом корма для скота и без фирмы
    const wrong = { nameHy: "Ծխախոտ", nameRu: "Сигарет", unit: "հատ", atgCode: "1214" };
    await upsertMasterCatalogItem({ ...wrong, barcode: CIGARETTES });
    await upsertMasterCatalogItem({ ...wrong, barcode: UNKNOWN });
    expect((await ask(CIGARETTES, store.syncToken)).body.item).toMatchObject({ atgCode: "2402", brand: "ARARAT", nameHy: "Ծխախոտ ARARAT", nameRu: "Сигареты Ararat Exclusive 115 мм", source: "shops" });
    // открытая база этого кода не знает: код понятен из названий на двух языках, а фирму никто не выдумывает
    expect((await ask(UNKNOWN, store.syncToken)).body.item).toMatchObject({ atgCode: "2402", brand: "", nameHy: "Ծխախոտ", nameRu: "Сигарет" });

    expect(await repairSharedCatalog()).toBe(2);
    expect(await repairSharedCatalog()).toBe(0);
    const saved = (await listMasterCatalog()).filter((item) => item.barcode);
    expect(saved.map(({ barcode, atgCode, brand }) => [barcode, atgCode, brand]).sort()).toEqual([[CIGARETTES, "2402", "ARARAT"], [UNKNOWN, "2402", ""]].sort());
  });

  it("второй магазин дополняет запись первого, но верное не портит", async () => {
    install();
    const { store } = await shop();
    const save = (sku: string, adgCode: string, brand?: string) =>
      upsertProduct(store.id, { sku, nameHy: "Ծխախոտ", nameRu: "Сигареты", adgCode, salePriceAmd: 700, barcodes: [UNKNOWN], ...(brand ? { brand } : {}) });
    const shared = async () => (await listMasterCatalog()).find((item) => item.barcode === UNKNOWN);
    await save("1", "1214");
    expect(await shared()).toMatchObject({ atgCode: "2402", brand: "" });
    await save("1", "2402", "Akhtamar");
    expect(await shared()).toMatchObject({ atgCode: "2402", brand: "Akhtamar" });
    await save("1", "1214", "Другая");
    expect(await shared()).toMatchObject({ atgCode: "2402", brand: "Akhtamar" });
  });

  it("новый товар получает фирму по штрихкоду, даже если её не вписали", async () => {
    install();
    const { store } = await shop();
    await upsertProduct(store.id, { sku: "1", nameHy: "Կոնյակ 5 տարի", nameRu: "Коньяк 5 лет", adgCode: "2208", salePriceAmd: 9000, barcodes: [COGNAC] });
    await upsertProduct(store.id, { sku: "2", nameHy: "Կոնյակ", nameRu: "Коньяк", adgCode: "2208", salePriceAmd: 900, barcodes: ["4850001001997"] });
    expect(Object.fromEntries((await listProducts(store.id)).map((p) => [p.sku, p.brand]))).toEqual({ 1: "ARARAT", 2: "" });
  });

  it("марку, названную в самом названии, узнаёт по таблице слов", () => {
    install();
    expect(brandInName("Коньяк Арарат 3 года", COGNAC)).toBe("");
    build(path.join(dir, "words.db"), ROWS, "2026-12-02T00:00:00.000Z");
    const words = new DatabaseSync(path.join(dir, "words.db"));
    words.exec("CREATE TABLE brand_word (word TEXT, armenian INTEGER, brand INTEGER, PRIMARY KEY (word, armenian)) WITHOUT ROWID; INSERT INTO brand_word SELECT 'ararat', 1, id FROM brand WHERE name = 'ARARAT'");
    words.close();
    vi.stubEnv("OPEN_CATALOG_FILE", path.join(dir, "words.db"));
    expect(brandInName("Коньяк Арарат 3 года", COGNAC)).toBe("ARARAT");
    expect(brandInName("Կոնյակ Արարատ", COGNAC)).toBe("ARARAT");
    expect(brandInName("Коньяк Арарат 3 года", "4600000000017")).toBe("");
  });

  it("русское название отдаёт по-армянски, незнакомое обычное слово опускает", () => {
    install();
    expect(inArmenian("Вино Талисман саперави")).toBe("Գինի սապերավի");
    build(path.join(dir, "common.db"), ROWS, "2026-12-03T00:00:00.000Z");
    const words = new DatabaseSync(path.join(dir, "common.db"));
    words.exec("CREATE TABLE common_word (root TEXT PRIMARY KEY) WITHOUT ROWID; INSERT INTO common_word VALUES ('справочник')");
    words.close();
    vi.stubEnv("OPEN_CATALOG_FILE", path.join(dir, "common.db"));
    expect(inArmenian("Вино Талисман саперави")).toBe("Գինի Տալիսման սապերավի");
    expect(inArmenian("Вино справочник")).toBe("Գինի");
    // сам товар непонятен: название остаётся русским
    expect(inArmenian("Справочник вино")).toBe("Справочник вино");
    expect(openToPublicItem(lookupOpenCatalog(JUICE)!)).toMatchObject({ nameHy: "Հյութ Արարատ նարինջ 1 լ", nameRu: "Сок Арарат апельсин 1 л", brand: "Арарат соки" });
  });

  it("файл Excel только со штрихкодами и ценами заполняется из базы", () => {
    install();
    const { rows, errors } = mapTable(readDelimited(`штрихкод;цена;остаток\n${JUICE};650;12\n${FACTS};900;3\n5449000000996;400;1\n`));
    expect(rows).toEqual([expect.objectContaining({ nameHy: "Հյութ Արարատ նարինջ 1 լ", nameRu: "Сок Арарат апельсин 1 л", brand: "Арарат соки", adgCode: "2009", price: 650, qty: 12, barcode: JUICE })]);
    expect(errors).toMatchObject([
      { line: 3, reason: "classifier_invalid", codeless: { nameHy: "Տոմատի սոուս ռեհան", nameRu: "Томатный соус Базилико" } },
      { line: 4, reason: "name_required" },
    ]);
  });

  it("состояние базы видит только владелец платформы", async () => {
    expect((await openStatus(new Request("https://shop.test/api/admin/catalog/open"))).status).toBe(403);
  });
});

describe("загрузка новой базы", () => {
  async function publish(rows: Row[], builtAt: string, sha?: string, bytes?: number): Promise<string> {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "mp-src-")), "b.db");
    build(file, rows, builtAt);
    const raw = readFileSync(file);
    const manifest = { file: "barcodes-1.db.gz", sha256: sha ?? createHash("sha256").update(raw).digest("hex"), bytes: bytes ?? raw.length, products: rows.length, builtAt };
    server?.close();
    server = createServer((req, res) => {
      if (req.url === "/barcodes.json") return res.end(JSON.stringify(manifest));
      if (req.url === "/barcodes-1.db.gz") return res.end(gzipSync(raw));
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it("скачивает, заменяет старую без перезапуска и второй раз ту же не качает", async () => {
    const first = await publish(ROWS.slice(0, 1), "2026-12-01T00:00:00.000Z");
    expect(await refreshOpenCatalog(first)).toBe(true);
    expect(lookupOpenCatalog(COGNAC)?.brand).toBe("ARARAT");
    expect(lookupOpenCatalog(JUICE)).toBeNull();
    expect(await refreshOpenCatalog(first)).toBe(false);
    const second = await publish(ROWS, "2027-01-03T00:00:00.000Z");
    expect(await refreshOpenCatalog(second)).toBe(true);
    expect(lookupOpenCatalog(JUICE)?.brand).toBe("Арарат соки");
  });

  it("испорченный файл не подменяет рабочую базу", async () => {
    install();
    const broken = await publish(ROWS.slice(0, 1), "2027-01-03T00:00:00.000Z", "0".repeat(64));
    await expect(refreshOpenCatalog(broken)).rejects.toThrow("checksum");
    expect(openCatalogStatus()).toMatchObject({ ready: true, products: 4, error: "barcodes checksum mismatch" });
    expect(existsSync(path.join(dir, "barcodes.db.part"))).toBe(false);
  });

  it("если на диске мало места, базу не качает", async () => {
    install();
    const huge = await publish(ROWS, "2027-01-03T00:00:00.000Z", undefined, 1e18);
    await expect(refreshOpenCatalog(huge)).rejects.toThrow("disk space");
    expect(lookupOpenCatalog(COGNAC)?.brand).toBe("ARARAT");
  });

  it("пока выпуска нет, это не ошибка", async () => {
    server = createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    expect(await refreshOpenCatalog(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`)).toBe(false);
    expect(openCatalogStatus().error).toBeNull();
    writeFileSync(path.join(dir, "note"), "");
  });

  it("незнакомому товару предлагает коды других товаров этой фирмы", async () => {
    install([
      [6261209611020, "Sahar sun(milk) 1L", "Sahar Sun", null, 3],
      [6261209612409, "Sahar sun strawberry milk 1L", "Sahar Sun", null, 3],
      [6261209612348, "Sahar sun(shyn) 1L", "Sahar Sun", null, 3],
      [6261209613000, "Молоко 2,5%", "Sahar Sun", "Молоко, сливки", 1],
      [6261209700000, "Сок яблочный", "Чужая", "Сок", 1],
    ]);
    const { store } = await shop();
    const near = async (barcode: string) => {
      const res = await lookup(new Request(`https://shop.test/api/catalog/lookup?barcode=${barcode}`, { headers: { authorization: `Bearer ${store.syncToken}` } }));
      return ((await res.json()) as { near: Array<{ code: string; nameHy: string }> }).near;
    };
    const shown = await near("6261209612348");
    expect(shown.map((hit) => hit.code)).toEqual(["0401", "2202"]);
    expect(shown[0]!.nameHy).toMatch(/[ա-և]/);
    // о самом товаре всё известно: чужие коды не нужны
    expect(await near("6261209613000")).toEqual([]);
    // в базе нет ни товара, ни соседей
    expect(await near("4000000000006")).toEqual([]);
  });
});
