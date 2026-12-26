import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { emptyDatabase } from "../types";
import { parseCatalogCsv, parseCatalogUpload } from "../catalog-import";
import {
  ensureMasterCatalogSeeded,
  importMasterCatalogCsv,
  listMasterCatalog,
  lookupMasterCatalog,
  searchMasterCatalog,
} from "../master-catalog";
import { MASTER_CATALOG_SEED } from "../master-catalog-seed";
import { atgHeadingCount, isOfficialAtgGoodsCode } from "../classifiers";
import { listProducts, registerStore, upsertProduct, ingestSyncEvents } from "../domain";

describe("Master catalog seed and official ԱՏԳ ԱԱ codes", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("loads 1,228 official headings and verifies every starter catalog code", async () => {
    expect(atgHeadingCount()).toBe(1228);
    expect(MASTER_CATALOG_SEED.length).toBeGreaterThanOrEqual(120);
    for (const row of MASTER_CATALOG_SEED) {
      expect(isOfficialAtgGoodsCode(row.atgCode), `${row.nameHy} ${row.atgCode}`).toBe(true);
      expect(row.nameHy.trim().length).toBeGreaterThan(1);
      expect(row.nameRu.trim().length).toBeGreaterThan(1);
    }
    await ensureMasterCatalogSeeded();
    const items = await listMasterCatalog();
    expect(items.length).toBeGreaterThanOrEqual(120);
    const milk = MASTER_CATALOG_SEED.find((row) => row.nameHy === "Կաթ 1 լ")!;
    expect((await lookupMasterCatalog(milk.barcode))?.atgCode).toBe("0401");
    expect((await searchMasterCatalog("Կանաչի")).some((item) => item.nameHy === "Կանաչի")).toBe(true);
  });

  it("does not copy master catalog items into a newly registered store inventory", async () => {
    const registered = await registerStore({
      storeName: "Empty Shop",
      ownerName: "Owner",
      phone: "099222001",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
    });
    expect(await listProducts(registered.storeId)).toHaveLength(0);
    await ensureMasterCatalogSeeded();
    expect((await listMasterCatalog()).length).toBeGreaterThanOrEqual(120);
    expect(await listProducts(registered.storeId)).toHaveLength(0);
  });
});

describe("CSV / Excel catalog import validation and upsert", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("rejects unofficial ԱՏԳ ԱԱ codes and upserts valid rows by barcode", async () => {
    const csv = [
      "barcode,nameHy,nameRu,atgCode,unit,categoryHy,categoryRu,defaultQuickTile",
      "4850003999911,Թեստ կաթ,Тест молоко,0401,հատ,Կաթնամթերք,Молочные продукты,false",
      "4850003999928,Վատ կոդ,Плохой код,9999,հատ,Նպարեղեն,Бакалея,false",
    ].join("\n");
    const parsed = parseCatalogCsv(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors.some((e) => e.field === "atgCode")).toBe(true);

    const first = await importMasterCatalogCsv(csv);
    expect(first.imported).toBe(1);
    expect(first.errors.length).toBeGreaterThan(0);

    const updatedCsv = [
      "barcode,nameHy,nameRu,atgCode,unit,categoryHy,categoryRu,defaultQuickTile",
      "4850003999911,Թեստ կաթ 2,Тест молоко 2,0401,հատ,Կաթնամթերք,Молочные продукты,true",
    ].join("\n");
    const second = await importMasterCatalogCsv(updatedCsv);
    expect(second.updated).toBe(1);
    expect((await lookupMasterCatalog("4850003999911"))?.nameHy).toBe("Թեստ կաթ 2");
    expect((await lookupMasterCatalog("4850003999911"))?.defaultQuickTile).toBe(true);
  });

  it("parses a CSV upload buffer the same way as text", () => {
    const csv = "barcode,nameHy,nameRu,atgCode,unit,categoryHy,categoryRu,defaultQuickTile\n,Հաց,Хлеб,1905,հատ,Հաց,Хлеб,true\n";
    const parsed = parseCatalogUpload("catalog.csv", Buffer.from(csv, "utf8"));
    expect(parsed.rows[0]?.nameHy).toBe("Հաց");
    expect(parsed.rows[0]?.defaultQuickTile).toBe(true);
    expect(parsed.errors).toHaveLength(0);
  });
});

describe("isQuickTile product sync", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("defaults barcode-less products to quick tiles and syncs desktop upserts", async () => {
    const registered = await registerStore({
      storeName: "Tile Shop",
      ownerName: "Owner",
      phone: "099222002",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
    });
    const bread = await upsertProduct(registered.storeId, {
      sku: "BREAD",
      nameHy: "Հաց",
      nameRu: "Хлеб",
      adgCode: "1905",
      salePriceAmd: 250,
      barcodes: [],
    });
    expect(bread.isQuickTile).toBe(true);

    await ingestSyncEvents(registered.storeId, [
      {
        id: "evt-1",
        idempotencyKey: "22222222-2222-4222-8222-222222222222",
        storeId: registered.storeId,
        terminalId: "till-1",
        eventType: "PRODUCT_UPSERTED",
        payload: {
          id: bread.id,
          sku: "BREAD",
          nameHy: "Հաց թարմ",
          nameRu: "Хлеб свежий",
          adgCode: "1905",
          dep: 1,
          unit: "հատ",
          salePriceAmd: 280,
          barcodes: [],
          isQuickTile: true,
        },
        createdAt: new Date().toISOString(),
        status: "pending",
        attempts: 0,
        lastError: null,
      },
    ]);
    const updated = (await listProducts(registered.storeId)).find((p) => p.id === bread.id)!;
    expect(updated.salePriceAmd).toBe(280);
    expect(updated.nameHy).toBe("Հաց թարմ");
    expect(updated.isQuickTile).toBe(true);
  });
});
