import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";
import { lineTotalAmd } from "../shared/money";
import { seedTillFixture } from "./helpers";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const classifiersDir = path.resolve(__dirname, "../../../../data/classifiers");

const opened: MarketProDb[] = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-db-"));
  const db = openDatabase({
    dbPath: path.join(dir, "till.sqlite"),
    schemaPath,
    classifiersDir,
  });
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length) {
    opened.pop()?.close();
  }
});

describe("SQLite offline data layer", () => {
  it("removes the scales port and the printer the program used to invent, once", () => {
    const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-devices-")), "till.sqlite");
    const reopen = () => openDatabase({ dbPath, schemaPath, classifiersDir });
    let db = reopen();
    expect(db.getSettings()).toMatchObject({ scalesComPort: "", printerHost: "" });
    db.setMeta("devicesCleaned", "");
    db.saveSettings({ scalesComPort: "COM3", printerHost: "192.168.1.60" });
    db.close();
    db = reopen();
    expect(db.getSettings()).toMatchObject({ scalesComPort: "", printerHost: "" });
    // а выбранное человеком остаётся, даже если совпало
    db.saveSettings({ scalesComPort: "COM3" });
    db.close();
    db = reopen();
    expect(db.getSettings().scalesComPort).toBe("COM3");
    db.close();
  });

  it("does not seed demo cashiers or fake products on a fresh terminal", () => {
    const db = tempDb();
    expect(db.listProducts()).toHaveLength(0);
    expect(db.listUsers()).toHaveLength(0);
    expect(db.getOpenShift()).toBeNull();
    expect(db.listHeldQueues()).toHaveLength(9);
    expect(db.getSettings().cloudUrl).toBe("https://marketpro.am");
    expect(db.getSettings().hdmHost).toBe("");
    expect(db.getSettings().hdmPort).toBe(1025);
    expect(db.getSettings().hdmCrn).toBe("");
  });

  it("atomically checks out a sale, decrements stock, and writes an outbox event", () => {
    const db = tempDb();
    seedTillFixture(db);
    const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
    const before = milk.stockQty;
    const line = {
      productId: milk.id,
      sku: milk.sku,
      nameHy: milk.nameHy,
      nameRu: milk.nameRu,
      adgCode: milk.adgCode,
      dep: milk.dep,
      unit: milk.unit,
      qty: 2,
      unitPriceAmd: milk.salePriceAmd,
      discountPct: 0,
      lineTotalAmd: lineTotalAmd(2, milk.salePriceAmd, 0),
    };
    const receipt = db.checkoutSale({
      cashierId: "cashier-1",
      items: [line],
      cashAmd: line.lineTotalAmd,
      cardAmd: 0,
      useExtPOS: false,
      fiscal: { rseq: 12, crn: "31008940", fiscal: "92543463" },
    });
    expect(receipt.type).toBe("sale");
    expect(receipt.items).toHaveLength(1);
    expect(db.getProduct(milk.id)?.stockQty).toBe(before - 2);
    expect(db.pendingOutboxCount()).toBeGreaterThan(0);
    const pending = db.listPendingOutbox();
    expect(pending.some((e) => e.event_type === "SALE_COMPLETED")).toBe(true);
    expect(pending.find((e) => e.event_type === "SALE_COMPLETED")?.idempotency_key).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("returns items proportionally, restores stock, and logs a return outbox event", () => {
    const db = tempDb();
    seedTillFixture(db);
    const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
    const bread = db.listProducts().find((p) => p.sku === "BREAD")!;
    const items = [milk, bread].map((p) => ({
      productId: p.id,
      sku: p.sku,
      nameHy: p.nameHy,
      nameRu: p.nameRu,
      adgCode: p.adgCode,
      dep: p.dep,
      unit: p.unit,
      qty: 1,
      unitPriceAmd: p.salePriceAmd,
      discountPct: 0,
      lineTotalAmd: p.salePriceAmd,
    }));
    const total = milk.salePriceAmd + bread.salePriceAmd;
    const sale = db.checkoutSale({
      cashierId: "cashier-1",
      items,
      cashAmd: 300,
      cardAmd: total - 300,
      useExtPOS: false,
      fiscal: { rseq: 20, crn: "31008940", fiscal: "111" },
    });
    const stockAfterSale = db.getProduct(milk.id)!.stockQty;
    const preview = db.previewReturn(sale.id, [{ rpid: 0, quantity: 1 }]);
    expect(preview.split.cashAmountForReturn + preview.split.cardAmountForReturn).toBe(preview.refundAmount);
    expect(preview.split.cashAmountForReturn).toBeGreaterThan(0);
    expect(preview.split.cardAmountForReturn).toBeGreaterThan(0);

    const ret = db.commitReturn({
      originalReceiptId: sale.id,
      items: [{ rpid: 0, quantity: 1 }],
      fiscal: { rseq: 21, crn: "31008940", fiscal: "222" },
      useExtPOS: false,
    });
    expect(ret.type).toBe("return");
    expect(db.getProduct(milk.id)?.stockQty).toBe(stockAfterSale + 1);
    expect(db.listPendingOutbox().some((e) => e.event_type === "RETURN_COMPLETED")).toBe(true);
  });

  it("adds up the shift: sales, returns, cash operations and what must be in the drawer", () => {
    const db = tempDb();
    seedTillFixture(db);
    const shift = db.getOpenShift()!;
    const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
    const line = { productId: milk.id, sku: milk.sku, nameHy: milk.nameHy, nameRu: milk.nameRu, adgCode: milk.adgCode, dep: milk.dep, unit: milk.unit, qty: 2, unitPriceAmd: milk.salePriceAmd, discountPct: 0, lineTotalAmd: 2 * milk.salePriceAmd };
    const sell = (cashAmd: number, cardAmd: number, rseq: number) => db.checkoutSale({ cashierId: "cashier-1", items: [line], cashAmd, cardAmd, useExtPOS: false, fiscal: { rseq, crn: "31008940", fiscal: String(rseq) } });
    const total = line.lineTotalAmd;
    const first = sell(total, 0, 1);
    sell(0, total, 2);
    db.commitReturn({ originalReceiptId: first.id, items: [{ rpid: 0, quantity: 1 }], useExtPOS: false, fiscal: { rseq: 3, crn: "31008940", fiscal: "3" } });
    db.recordCashOp(true, 5000, "in");
    db.recordCashOp(false, 1200, "out");
    const half = total / 2;
    expect(db.shiftTotals(shift.id)).toEqual({
      salesCount: 2, salesAmd: 2 * total, cashSalesAmd: total, cardSalesAmd: total,
      returnsCount: 1, returnsAmd: half, cashReturnsAmd: half, cardReturnsAmd: 0,
      advancesCount: 0, advancesCashAmd: 0, advancesCardAmd: 0,
      cashInAmd: 5000, cashOutAmd: 1200, expectedCashAmd: shift.openingCashAmd + total - half + 5000 - 1200,
    });
    expect(db.lastShiftClosedAt()).toBeNull();
    db.closeShift(1000, "Z");
    expect(Date.parse(db.lastShiftClosedAt()!)).toBeGreaterThan(Date.now() - 5000);
  });

  it("carries the whole official ԱՏԳ list, finds codes offline and refuses invented ones", () => {
    const db = tempDb();
    const count = () => (db.sqlite.prepare("SELECT COUNT(*) AS c FROM classifiers").get() as { c: number }).c;
    expect(count()).toBe(1228 + 322);
    expect(db.searchClassifiers("молоко")[0]!.code).toBe("0401");
    expect(db.suggestClassifiers("Կոկա Կոլա 0.5լ", "")[0]!.code).toBe("2202");
    expect(db.checkClassifier("1214", "Ծխախոտ", "Сигарет")?.code).toBe("2402");
    expect(db.checkClassifier("2402", "Ծխախոտ", "Сигарет")).toBeNull();
    expect(db.isValidClassifier("0401")).toBe(true);
    expect(db.isValidClassifier("9999")).toBe(false);
    expect((db.sqlite.prepare("SELECT name_ru FROM classifiers WHERE code = '95.23'").get() as { name_ru: string }).name_ru).not.toBe("95.23");
  });

  it("refreshes the list after an update of the program", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-atg-"));
    const options = { dbPath: path.join(dir, "till.sqlite"), schemaPath, classifiersDir };
    const old = openDatabase(options);
    old.sqlite.exec("DELETE FROM classifiers WHERE code <> '0401'; UPDATE settings SET value = 'old' WHERE key = 'classifiersEdition'");
    old.close();
    const db = openDatabase(options);
    opened.push(db);
    expect((db.sqlite.prepare("SELECT COUNT(*) AS c FROM classifiers").get() as { c: number }).c).toBe(1228 + 322);
  });

  it("persists held queues 1-9 across database reopen", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-q-"));
    const dbPath = path.join(dir, "till.sqlite");
    const db = openDatabase({ dbPath, schemaPath, classifiersDir });
    db.saveHeldQueue(4, "cashier-1", [
      {
        productId: "x",
        sku: "X",
        nameHy: "Թեստ",
        nameRu: "Тест",
        adgCode: "0406",
        dep: 1,
        unit: "հատ",
        qty: 3,
        unitPriceAmd: 100,
        discountPct: 0,
        lineTotalAmd: 300,
      },
    ]);
    db.close();
    const reopened = openDatabase({ dbPath, schemaPath, classifiersDir });
    opened.push(reopened);
    expect(reopened.loadHeldQueue(4)?.items[0]?.qty).toBe(3);
  });
});
