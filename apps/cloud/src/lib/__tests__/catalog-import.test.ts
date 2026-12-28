import { catalogSeed } from "../catalog-seed-state";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { mutateDb, readDb, resetFileStoreForTestsAsync } from "../file-store";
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
import { listProducts, registerStore, upsertProduct, ingestSyncEvents, getStore } from "../domain";
import { isRetailIndustry } from "@marketpro/shared";
import { catalogResponseHasPrivateFields, contributeAnonymousCatalogInDb, toPublicCatalogItem } from "../master-catalog";
import { computeEan13CheckDigit } from "@marketpro/shared";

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
      expect(isRetailIndustry(row.industry), `${row.nameHy} ${row.industry}`).toBe(true);
      expect(row.nameHy.trim().length).toBeGreaterThan(1);
      expect(row.nameRu.trim().length).toBeGreaterThan(1);
    }
    await ensureMasterCatalogSeeded();
    const items = await listMasterCatalog();
    expect(items.length).toBeGreaterThanOrEqual(120);
    const milk = MASTER_CATALOG_SEED.find((row) => row.nameHy === "Կաթ 1 լ")!;
    expect(milk.barcode).toBe("");
    expect((await searchMasterCatalog("Կաթ 1 լ")).find((item) => item.nameHy === "Կաթ 1 լ")?.atgCode).toBe("0401");
    expect(MASTER_CATALOG_SEED.every((row) => row.barcode === "")).toBe(true);
    expect((await searchMasterCatalog("Կանաչի")).some((item) => item.nameHy === "Կանաչի")).toBe(true);
  });

  it("removes legacy invented 4850003 barcodes from seeded goods but keeps the goods and their ԱՏԳ ԱԱ codes", async () => {
    await ensureMasterCatalogSeeded();
    const milk = MASTER_CATALOG_SEED.find((row) => row.nameHy === "Կաթ 1 լ")!;
    await mutateDb((db) => {
      const row = db.masterCatalog.find((item) => item.nameHy === milk.nameHy)!;
      row.barcode = "4850003000127";
      // реальный товар магазина с настоящим штрихкодом не должен пострадать
      db.masterCatalog.push({ ...row, id: "real-1", barcode: "5449000000996", nameHy: "Իրական ապրանք", nameRu: "Реальный товар" });
    });
    catalogSeed.done = false; // сайт перезапустили
    await ensureMasterCatalogSeeded();
    const db = await readDb();
    const milkRows = db.masterCatalog.filter((item) => item.nameHy === milk.nameHy);
    expect(milkRows).toHaveLength(1);
    expect(milkRows[0]!.barcode).toBe("");
    expect(milkRows[0]!.atgCode).toBe("0401");
    expect(db.masterCatalog.some((item) => item.barcode === "5449000000996")).toBe(true);
    expect(db.masterCatalog.some((item) => /^4850003\d{6}$/.test(item.barcode ?? "") && item.nameHy === milk.nameHy)).toBe(false);
  });

  it("does not copy master catalog items into a newly registered store inventory", async () => {
    const registered = await registerStore({
      storeName: "Empty Shop",
      ownerName: "Owner",
      phone: "099222001",
      email: "empty-shop@shop.am",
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
      email: "tile-shop@shop.am",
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

function ean(body12: string): string {
  return body12 + computeEan13CheckDigit(body12);
}

describe("Anonymous price-free crowd enrichment and industry isolation", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("auto-populates the global master catalog from a store barcode without price, stock, or storeId", async () => {
    const registered = await registerStore({
      storeName: "Crowd Shop",
      ownerName: "Owner",
      phone: "099333001",
      email: "crowd-shop@shop.am",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
      industries: ["auto_parts"],
    });
    const barcode = ean("485000388801");
    await upsertProduct(registered.storeId, {
      sku: "OIL-5W30",
      nameHy: "Շարժիչի յուղ թեստ",
      nameRu: "Моторное масло тест",
      adgCode: "2710",
      unit: "հատ",
      salePriceAmd: 12500,
      costPriceAmd: 9000,
      stockQty: 7,
      barcodes: [barcode],
      industry: "auto_parts",
    });
    const item = await lookupMasterCatalog(barcode);
    expect(item?.nameHy).toBe("Շարժիչի յուղ թեստ");
    expect(item?.industry).toBe("auto_parts");
    expect(item?.atgCode).toBe("2710");
    const publicItem = toPublicCatalogItem(item!);
    expect(catalogResponseHasPrivateFields(publicItem)).toBe(false);
    expect(JSON.stringify(publicItem)).not.toMatch(/12500|9000|Crowd Shop|storeId|salePriceAmd|costPriceAmd/);
    const store = await getStore(registered.storeId);
    expect(store?.industries).toEqual(["auto_parts"]);
  });

  it("does not push barcode-less products into the global master catalog", async () => {
    const registered = await registerStore({
      storeName: "Loose Shop",
      ownerName: "Owner",
      phone: "099333002",
      email: "loose-shop@shop.am",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
    });
    await ensureMasterCatalogSeeded();
    const before = (await listMasterCatalog()).length;
    await upsertProduct(registered.storeId, {
      sku: "GREENS",
      nameHy: "Կանաչի խանութ",
      nameRu: "Зелень магазина",
      adgCode: "0709",
      salePriceAmd: 400,
      barcodes: [],
    });
    await mutateDb((db) => contributeAnonymousCatalogInDb(db, registered.storeId, {
      nameHy: "Կանաչի խանութ",
      nameRu: "Зелень магазина",
      adgCode: "0709",
      unit: "կգ",
      barcodes: [],
    }));
    expect((await listMasterCatalog()).some((item) => item.nameHy === "Կանաչի խանութ")).toBe(false);
    expect((await listMasterCatalog()).length).toBe(before);
  });

  it("keeps auto parts, building materials, and grocery catalog results separated by store industries", async () => {
    await ensureMasterCatalogSeeded();
    const groceryStore = { industries: ["grocery"], allIndustries: false };
    const autoStore = { industries: ["auto_parts"], allIndustries: false };
    const buildStore = { industries: ["building_materials"], allIndustries: false };
    const groceryHits = await searchMasterCatalog("Կաթ", 40, { store: groceryStore });
    const autoHits = await searchMasterCatalog("յուղ", 40, { store: autoStore });
    const buildHits = await searchMasterCatalog("Ցեմենտ", 40, { store: buildStore });
    expect(groceryHits.every((item) => item.industry === "grocery")).toBe(true);
    expect(groceryHits.some((item) => item.nameHy.includes("Կաթ"))).toBe(true);
    expect(autoHits.every((item) => item.industry === "auto_parts")).toBe(true);
    expect(autoHits.some((item) => item.industry === "auto_parts")).toBe(true);
    expect(buildHits.every((item) => item.industry === "building_materials")).toBe(true);
    expect((await searchMasterCatalog("Ցեմենտ", 40, { store: groceryStore })).some((item) => item.nameHy.includes("Ցեմենտ"))).toBe(false);
    expect((await searchMasterCatalog("Կաթ", 40, { store: autoStore })).some((item) => item.nameHy.includes("Կաթ"))).toBe(false);
    expect((await searchMasterCatalog("Կաթ", 40, { store: { industries: ["grocery"], allIndustries: true } })).some((item) => item.nameHy.includes("Կաթ"))).toBe(true);
    expect(
      (await searchMasterCatalog("Ցեմենտ", 40, { store: { industries: ["grocery", "building_materials"], allIndustries: false } })).some(
        (item) => item.nameHy.includes("Ցեմենտ")
      )
    ).toBe(true);
  });
});
