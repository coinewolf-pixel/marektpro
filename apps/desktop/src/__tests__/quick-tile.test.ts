import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { filterQuickTileProducts } from "@marketpro/shared";
import { openDatabase, type MarketProDb } from "../main/db";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-tile-"));
  const db = openDatabase({ dbPath: path.join(dir, "till.sqlite"), schemaPath });
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

describe("Desktop isQuickTile persistence and POS filtering", () => {
  it("stores isQuickTile, syncs catalog pulls, and filters POS tiles", () => {
    const db = tempDb();
    const bread = db.upsertProduct({
      sku: "BREAD",
      nameHy: "Հաց",
      nameRu: "Хлеб",
      adgCode: "1905",
      dep: 1,
      unit: "հատ",
      salePriceAmd: 250,
      barcodes: [],
    });
    const milk = db.upsertProduct({
      sku: "MILK",
      nameHy: "Կաթ",
      nameRu: "Молоко",
      adgCode: "0401",
      dep: 1,
      unit: "հատ",
      salePriceAmd: 520,
      barcodes: ["4850001000016"],
      isQuickTile: false,
    });
    expect(bread.isQuickTile).toBe(true);
    expect(milk.isQuickTile).toBe(false);
    expect(filterQuickTileProducts(db.listProducts()).map((p) => p.sku)).toEqual(["BREAD"]);

    db.applyCatalogPull([
      {
        id: milk.id,
        sku: "MILK",
        nameHy: "Կաթ 1լ",
        nameRu: "Молоко 1л",
        adgCode: "0401",
        dep: 1,
        unit: "հատ",
        salePriceAmd: 540,
        barcodes: ["4850001000016"],
        isQuickTile: true,
        isActive: true,
      },
    ]);
    expect(db.getProduct(milk.id)?.salePriceAmd).toBe(540);
    expect(db.getProduct(milk.id)?.isQuickTile).toBe(true);
    expect(db.listPendingOutbox().some((e) => e.event_type === "PRODUCT_UPSERTED")).toBe(true);
  });

  it("searches cached master catalog templates by name", () => {
    const db = tempDb();
    db.replaceMasterCatalog([
      {
        id: "tpl-1",
        barcode: "",
        nameHy: "Կանաչի",
        nameRu: "Зелень",
        unit: "կգ",
        atgCode: "0709",
        categoryHy: "Կանաչեղեն",
        categoryRu: "Зелень",
        industry: "grocery",
        defaultQuickTile: true,
      },
    ]);
    expect(db.searchMasterCatalog("Կանաչի")[0]?.atgCode).toBe("0709");
  });
});
