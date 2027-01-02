import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it } from "vitest";
import { lookupBarcodeOnline } from "../main/barcode-lookup";
import { openDatabase, type MarketProDb } from "../main/db";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-brand-")), "till.sqlite");
const open = (dbPath = file()) => {
  const db = openDatabase({ dbPath, schemaPath });
  opened.push(db);
  return db;
};
afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

const COGNAC = { sku: "1", nameHy: "Կոնյակ", nameRu: "Коньяк", adgCode: "2208", dep: 1, unit: "հատ", salePriceAmd: 9000, barcodes: ["4850001001065"] };

it("keeps the brand, sends it to the site and does not lose it when an old site says nothing about it", () => {
  const db = open();
  const saved = db.upsertProduct({ ...COGNAC, brand: " ARARAT " });
  expect(saved.brand).toBe("ARARAT");
  const sent = db.listPendingOutbox().map((row) => JSON.parse(row.payload_json) as { brand?: string });
  expect(sent.at(-1)?.brand).toBe("ARARAT");
  db.applyCatalogPull([{ id: saved.id, salePriceAmd: 9500 }]);
  expect(db.getProduct(saved.id)).toMatchObject({ salePriceAmd: 9500, brand: "ARARAT" });
  db.applyCatalogPull([{ id: saved.id, brand: "Арарат" }]);
  expect(db.getProduct(saved.id)?.brand).toBe("Арарат");
});

it("adds the brand to the base of a till installed earlier and asks the site for brands again", () => {
  const dbPath = file();
  const first = open(dbPath);
  const { id } = first.upsertProduct(COGNAC);
  first.setMeta("catalogCursor", "2026-12-29T00:00:00.000Z");
  first.setMeta("masterCatalogVersion", "7:x");
  first.close();
  opened.pop();
  const raw = new Database(dbPath);
  raw.exec("ALTER TABLE products DROP COLUMN brand; ALTER TABLE master_catalog DROP COLUMN brand");
  raw.close();

  const db = open(dbPath);
  expect(db.getProduct(id)).toMatchObject({ nameRu: "Коньяк", brand: "" });
  expect(db.getMeta("catalogCursor")).toBe("");
  expect(db.getMeta("masterCatalogVersion")).toBe("");
  db.replaceMasterCatalog([{ id: "m1", barcode: "4850009740010", nameHy: "Հյութ", nameRu: "Сок", unit: "հատ", atgCode: "2009", categoryHy: "", categoryRu: "", industry: "grocery", defaultQuickTile: false, brand: "Арарат" }]);
  expect(db.searchMasterCatalog("4850009740010", 20, true)[0]).toMatchObject({ nameRu: "Сок", brand: "Арарат" });
});

it("asks the site about an unknown barcode and stays quiet without internet", async () => {
  const settings = { cloudUrl: "https://shop.test/", apiToken: "key" };
  const calls: Array<[string, RequestInit | undefined]> = [];
  const answer = (item: unknown, status = 200) =>
    (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify({ item }), { status });
    }) as unknown as typeof fetch;
  const item = { barcode: "4850001001065", nameHy: "Коньяк Ararat", nameRu: "Коньяк Ararat", brand: "ARARAT", atgCode: "2208" };

  expect(await lookupBarcodeOnline(settings, "4850001001065", answer(item))).toMatchObject({ hit: { brand: "ARARAT" }, near: [] });
  expect(calls[0]![0]).toBe("https://shop.test/api/catalog/lookup?barcode=4850001001065");
  expect(calls[0]![1]?.headers).toEqual({ authorization: "Bearer key" });
  expect(await lookupBarcodeOnline(settings, "4850001001065", answer(null))).toEqual({ hit: null, near: [] });
  expect(await lookupBarcodeOnline(settings, "4850001001065", answer(item, 500))).toBeUndefined();
  // ответ не про тот код
  expect(await lookupBarcodeOnline(settings, "4850009740010", answer(item))).toEqual({ hit: null, near: [] });
  const offline = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  expect(await lookupBarcodeOnline(settings, "4850001001065", offline)).toBeUndefined();
  // касса ещё не подключена к магазину: спрашивать не у кого
  expect(await lookupBarcodeOnline({ cloudUrl: "https://shop.test", apiToken: "" }, "4850001001065", offline)).toBeUndefined();
});
