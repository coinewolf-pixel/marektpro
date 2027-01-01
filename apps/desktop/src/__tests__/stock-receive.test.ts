import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { salesAllowed } from "@marketpro/shared";
import { openDatabase, type MarketProDb } from "../main/db";
import { SyncWorker } from "../main/sync-worker";
import { seedTillFixture } from "./helpers";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];

function open(dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-stock-")), "till.sqlite")) {
  const db = openDatabase({ dbPath, schemaPath });
  opened.push(db);
  return { db, dbPath };
}

function boundTill() {
  const { db, dbPath } = open();
  seedTillFixture(db);
  db.saveSettings({ cloudUrl: "https://cloud.example", apiToken: "tok", storeId: "s", terminalId: "till-1", branchId: "br-1" });
  const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
  return { db, dbPath, milk };
}

const events = (db: MarketProDb, type: string) =>
  db.listPendingOutbox(500).filter((e) => e.event_type === type).map((e) => JSON.parse(e.payload_json) as Record<string, any>);

function sell(db: MarketProDb, product: { id: string; sku: string; nameHy: string; nameRu: string; adgCode: string; unit: string }, qty: number) {
  return db.checkoutSale({
    cashierId: "cashier-1",
    items: [{ productId: product.id, sku: product.sku, nameHy: product.nameHy, nameRu: product.nameRu, adgCode: product.adgCode, dep: 1, unit: product.unit, qty, unitPriceAmd: 100, discountPct: 0, lineTotalAmd: qty * 100 }],
    cashAmd: qty * 100,
    cardAmd: 0,
    useExtPOS: false,
    fiscal: { rseq: 1, crn: "31008940", fiscal: "1" },
  });
}

/** Облако, которое помнит принятые события и отдаёт заданный остаток. */
function cloud(features: string[] | undefined, stockQty: () => number, productId: string) {
  const received: Array<{ eventType: string; idempotencyKey: string }> = [];
  const pulls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.includes("/api/sync/push")) {
      const body = JSON.parse(String(init?.body)) as { events: typeof received };
      received.push(...body.events);
      return json({ acceptedKeys: body.events.map((e) => e.idempotencyKey), duplicateKeys: [] });
    }
    if (url.includes("/api/sync/bind")) return json({});
    if (url.includes("probe=1")) return json({ features });
    pulls.push(url);
    return json({ features, serverTime: "2027-01-05T10:00:00.000Z", products: [{ id: productId, stockQty: stockQty() }] });
  };
  return { received, pulls, fetchImpl };
}

afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

describe("receiving goods on the till", () => {
  it("adds stock, records the event for the cabinet and refuses the same batch twice", () => {
    const { db, milk } = boundTill();
    db.receiveStock({ batchId: "batch-0001", lines: [{ productId: milk.id, qty: 5, costPriceAmd: 410 }, { productId: milk.id, qty: 2.5 }] });
    expect(db.getProduct(milk.id)).toMatchObject({ stockQty: milk.stockQty + 7.5, costPriceAmd: 410 });
    expect(events(db, "STOCK_MOVED")).toHaveLength(1);
    expect(events(db, "STOCK_MOVED")[0]).toMatchObject({ type: "receive", lines: [{ productId: milk.id, sku: "MILK-1L", qty: 7.5, costPriceAmd: 410 }] });
    expect(() => db.receiveStock({ batchId: "batch-0001", lines: [{ productId: milk.id, qty: 1 }] })).toThrow("already_received");
    expect(db.getProduct(milk.id)?.stockQty).toBe(milk.stockQty + 7.5);
  });

  it("passes the expiry date to the cabinet and drops what is not a date", () => {
    const { db, milk } = boundTill();
    const other = db.listProducts().find((p) => p.id !== milk.id)!;
    db.receiveStock({ lines: [{ productId: milk.id, qty: 5, expiresOn: "2027-02-10" }, { productId: milk.id, qty: 1 }, { productId: other.id, qty: 1, expiresOn: "10.02.2027" }] });
    const lines = events(db, "STOCK_MOVED")[0]!.lines as Array<Record<string, unknown>>;
    expect(lines[0]).toMatchObject({ qty: 6, expiresOn: "2027-02-10" });
    expect(lines[1]).not.toHaveProperty("expiresOn");
  });

  it("changes nothing when any line is wrong", () => {
    const { db, milk } = boundTill();
    expect(() => db.receiveStock({ lines: [{ productId: milk.id, qty: 5 }, { productId: "nope", qty: 1 }] })).toThrow("product_not_found");
    expect(() => db.receiveStock({ lines: [{ productId: milk.id, qty: -3 }] })).toThrow("invalid_qty");
    expect(db.getProduct(milk.id)?.stockQty).toBe(milk.stockQty);
    expect(events(db, "STOCK_MOVED")).toHaveLength(0);
  });

  it("editing a product card never rewrites the stock", () => {
    const { db, milk } = boundTill();
    db.receiveStock({ lines: [{ productId: milk.id, qty: 4 }] });
    db.upsertProduct({ ...milk, salePriceAmd: 700, stockQty: milk.stockQty });
    expect(db.getProduct(milk.id)).toMatchObject({ stockQty: milk.stockQty + 4, salePriceAmd: 700 });
  });

  it("frees the barcode of a deleted product and names a busy one", () => {
    const { db, milk } = boundTill();
    const fresh = { sku: "NEW", nameHy: "Նոր", nameRu: "Новый", adgCode: "0401", dep: 1, unit: "հատ", salePriceAmd: 100, barcodes: milk.barcodes };
    expect(() => db.upsertProduct(fresh)).toThrow(`barcode_taken:${milk.barcodes[0]}`);
    db.deleteProduct(milk.id);
    const saved = db.upsertProduct(fresh);
    expect(db.findProductByBarcode(milk.barcodes[0]!)?.id).toBe(saved.id);
  });
});

describe("one stock for the till and the cabinet", () => {
  it("holds receipts until the cloud understands them, without blocking sales", async () => {
    const { db, milk } = boundTill();
    db.receiveStock({ lines: [{ productId: milk.id, qty: 5 }] });
    sell(db, milk, 1);
    const old = cloud(undefined, () => 999, milk.id);
    await new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl: old.fetchImpl }).syncNow();
    expect(old.received.map((e) => e.eventType)).toContain("SALE_COMPLETED");
    expect(old.received.map((e) => e.eventType)).not.toContain("STOCK_MOVED");
    expect(db.getProduct(milk.id)?.stockQty).toBe(milk.stockQty + 4); // остаток старого облака не берём
    expect(events(db, "STOCK_MOVED")).toHaveLength(1);
  });

  it("takes the cabinet stock and keeps what the till has not sent yet", async () => {
    const { db, milk } = boundTill();
    let duringPull: (() => void) | null = () => sell(db, milk, 2);
    const next = cloud(["stock"], () => {
      duringPull?.(); // продажа, пока ответ облака ещё в пути
      duringPull = null;
      return 100;
    }, milk.id);
    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl: next.fetchImpl });
    await worker.syncNow();
    expect(db.getProduct(milk.id)?.stockQty).toBe(98);
    db.receiveStock({ lines: [{ productId: milk.id, qty: 10 }] });
    expect(db.getProduct(milk.id)?.stockQty).toBe(108);
    // первая сверка полная, дальше только изменения по времени сервера
    await worker.syncNow();
    expect(next.pulls[0]).not.toContain("since=");
    expect(next.pulls[1]).toContain("since=2027-01-05");
  });

  it("sends the stock collected by older versions once, before trusting the cabinet", async () => {
    const { db, dbPath, milk } = boundTill();
    // касса работала на старой версии: отметки о сверке ещё нет
    db.sqlite.prepare("DELETE FROM settings WHERE key = 'meta.stockSnapshot'").run();
    db.sqlite.prepare("UPDATE products SET stock_qty = 77 WHERE id = ?").run(milk.id);
    opened.pop()!.close();
    const again = open(dbPath).db;
    expect(events(again, "STOCK_SNAPSHOT")[0]?.lines).toContainEqual({ productId: milk.id, sku: "MILK-1L", qty: 77 });
    opened.pop()!.close();
    expect(events(open(dbPath).db, "STOCK_SNAPSHOT")).toHaveLength(1);
  });
});

describe("what the till hears from the cloud", () => {
  it("closes for an unpaid shop only after the last shift, keeps the sales and opens again by itself", async () => {
    const { db, milk } = boundTill();
    db.saveSettings({ locale: "ru" });
    sell(db, milk, 1);
    const refuse: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "store_suspended", messageHy: "Կասեցված է", messageRu: "Доступ приостановлен" }), { status: 403 });
    const closed = Date.parse("2027-01-08T12:00:00Z");
    let clock = closed;
    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl: refuse, now: () => clock });
    db.setAccess({ state: "grace", until: "2027-01-05T12:00:00.000Z", closesAt: null, billNo: "MP482913" });
    expect((await worker.syncNow()).access).toMatchObject({ state: "closed", billNo: "MP482913", closedAt: new Date(closed).toISOString() });
    // повторный отказ не продлевает последнюю смену
    clock += 5 * 3_600_000;
    const access = (await worker.syncNow()).access;
    expect(access?.closedAt).toBe(new Date(closed).toISOString());
    expect([salesAllowed(access, closed + 23 * 3_600_000), salesAllowed(access, closed + 25 * 3_600_000)]).toEqual([true, false]);
    expect(events(db, "SALE_COMPLETED")).toHaveLength(1);
    sell(db, milk, 1);
    db.closeShift(0, "Z");
    expect(() => db.openShift("cashier-1", 0)).toThrow("ACCESS_CLOSED");

    // интернет пропал: касса остаётся в том состоянии, которое сообщил сайт
    const silent = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl: async () => { throw new Error("no network"); } });
    expect((await silent.syncNow()).access?.state).toBe("closed");

    const open = cloud(["stock"], () => 10, milk.id);
    const back = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl: open.fetchImpl });
    expect((await back.syncNow()).access).toBeNull();
    expect(db.openShift("cashier-1", 0).id).toBeTruthy();
    expect(open.received.map((e) => e.eventType)).toContain("SALE_COMPLETED");
  });

  it("asks for the common catalog only when it has changed", async () => {
    const { db, milk } = boundTill();
    const net = cloud(["stock"], () => 10, milk.id);
    const item = { id: "c1", barcode: "4850000000990", nameHy: "Թեյ", nameRu: "Чай", unit: "հատ", atgCode: "0902", categoryHy: "", categoryRu: "", industry: "grocery", defaultQuickTile: false };
    const fetchImpl: typeof fetch = async (input, init) => {
      const res = await net.fetchImpl(input, init);
      if (!String(input).includes("/api/sync/pull") || String(input).includes("probe")) return res;
      const fresh = String(input).includes("catalogVersion=1%3Aa");
      return new Response(JSON.stringify({ ...((await res.json()) as object), catalogVersion: "1:a", masterCatalog: fresh ? [] : [item] }), { status: 200 });
    };
    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl });
    await worker.syncNow();
    await worker.syncNow();
    expect(net.pulls[0]).toMatch(/catalogVersion=(&|$)/);
    expect(net.pulls[1]).toContain("catalogVersion=1%3Aa");
    expect(db.searchMasterCatalog("4850000000990")).toHaveLength(1);
  });
});
