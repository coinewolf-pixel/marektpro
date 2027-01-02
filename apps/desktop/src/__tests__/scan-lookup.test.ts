import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { barcodeSpellings, computeEan13CheckDigit, matchProductByBarcode } from "@marketpro/shared";
import { openDatabase, type MarketProDb } from "../main/db";
import { resolveScan } from "../main/runtime";
import { seedTillFixture } from "./helpers";

const GS = "\u001d";
const ean = (twelve: string) => twelve + computeEan13CheckDigit(twelve);
let db: MarketProDb;
const add = (id: string, barcodes: string[], more: object = {}) => db.upsertProduct({ id, sku: id, nameHy: id, nameRu: id, adgCode: "1905", dep: 1, unit: "հատ", salePriceAmd: 100, barcodes, ...more });

beforeEach(() => {
  db = openDatabase({ dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-scan-")), "till.sqlite"), schemaPath: path.resolve(__dirname, "../../db/schema.sql") });
  seedTillFixture(db);
});
afterEach(() => db.close());

describe("товар по скану", () => {
  it("находит то же, что поиск по всему списку, но список не читает", () => {
    add("upc", ["012345678905"]);
    add("ean-of-upc", ["0036000291452"]);
    add("short", ["48517867"]);
    add("two", ["4860000000017", "4860000000024"]);
    add("cheese", [], { weightPlu: "123", unit: "կգ" });
    add("ham", [], { weightPlu: "00456", unit: "կգ" });
    // свой штрихкод на «весовом» префиксе важнее номера на весах
    add("own", [ean("200012300500")]);
    add("gone", ["4860000000031"]);
    db.deleteProduct("gone");
    const scans = [
      "4850001000016", " 4850001000016 ", "012345678905", "0012345678905", "0036000291452", "036000291452", "48517867", "4860000000024",
      ean("200012300250"), ean("200045600750"), ean("200099900750"), ean("200012300500"), "4860000000031", "4999999999999", "", "abc",
      `0104850001000016215AbC12${GS}93dGVz`, `0100000048517867215AbC12${GS}93dGVz`, `0100012345678905215AbC12${GS}93dGVz`, `0104999999999999215AbC12${GS}93dGVz`,
    ];
    const expected = scans.map((code) => matchProductByBarcode(code, db.listProducts()));
    expect(expected.filter(Boolean)).toHaveLength(13);
    const whole = vi.spyOn(db, "listProducts");
    expect(scans.map((code) => resolveScan(db, code))).toEqual(expected);
    expect(whole).not.toHaveBeenCalled();
  });

  it("знает все написания кода и ничего лишнего", () => {
    expect(barcodeSpellings("012345678905")).toEqual(["012345678905", "0012345678905"]);
    expect(barcodeSpellings("0012345678905")).toEqual(["0012345678905", "012345678905"]);
    expect(barcodeSpellings("4850001000016")).toEqual(["4850001000016"]);
    expect(barcodeSpellings("  ")).toEqual([]);
  });

  it("показывает девять очередей одним запросом", () => {
    const line = { productId: "milk-1", sku: "MILK-1L", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", dep: 1, unit: "հատ", qty: 2, unitPriceAmd: 520, discountPct: 0, lineTotalAmd: 1040 };
    db.saveHeldQueue(3, "cashier-1", [line]);
    const queues = db.listHeldQueues();
    expect(queues.map((q) => [q.slot, q.label, q.items.length])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((slot) => [slot, String(slot), slot === 3 ? 1 : 0]));
    expect(queues[2]).toEqual(db.loadHeldQueue(3));
  });
});
