import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { openDatabase, type MarketProDb } from "../main/db";
import { executeFiscalSale } from "../main/checkout";
import {
  buildResponseHeader,
  derivePasswordKey,
  encrypt3Des,
  parseRequestHeader,
} from "../devices/hdm-client";
import { lineTotalAmd } from "../shared/money";
import { cartAfterFiscalCheckout, successBannerAfterCartChange } from "../shared/pos-checkout";
import type { CartLine } from "../shared/types";
import { allowCashierDiscount, seedTillFixture } from "./helpers";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const classifiersDir = path.resolve(__dirname, "../../../../data/classifiers");
const SESSION_KEY = Buffer.alloc(24, 7);
const SESSION_KEY_B64 = SESSION_KEY.toString("base64");
const REAL_CRN = "44556677";
const REAL_RSEQ = 501;
const REAL_FISCAL = "99887766";

const opened: MarketProDb[] = [];
const servers: Array<{ close: () => Promise<void> }> = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-checkout-"));
  const db = openDatabase({
    dbPath: path.join(dir, "till.sqlite"),
    schemaPath,
    classifiersDir,
  });
  allowCashierDiscount(db);
  opened.push(db);
  return db;
}

function milkLine(db: MarketProDb): CartLine {
  const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
  return {
    productId: milk.id,
    sku: milk.sku,
    nameHy: milk.nameHy,
    nameRu: milk.nameRu,
    adgCode: milk.adgCode,
    dep: milk.dep,
    unit: milk.unit,
    qty: 2,
    unitPriceAmd: milk.salePriceAmd,
    discountPct: 5,
    lineTotalAmd: lineTotalAmd(2, milk.salePriceAmd, 5),
  };
}

async function startMockHdm(options?: {
  password?: string;
  salePayload?: Record<string, unknown>;
  hang?: boolean;
}): Promise<{ port: number; close: () => Promise<void> }> {
  const password = options?.password ?? "hdm-pass";
  const passwordKey = derivePasswordKey(password);
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    if (options?.hang) return;
    const chunks: Buffer[] = [];
    socket.on("data", (chunk) => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length < 12) return;
      const header = parseRequestHeader(buf.subarray(0, 12));
      if (buf.length < 12 + header.length) return;
      const key = header.op === HDM_OP.LOGIN || header.op === HDM_OP.LIST ? passwordKey : SESSION_KEY;
      let payload: Record<string, unknown> = {};
      if (header.op === HDM_OP.LOGIN) payload = { key: SESSION_KEY_B64 };
      if (header.op === HDM_OP.SALE_RECEIPT) {
        payload = options?.salePayload ?? { rseq: REAL_RSEQ, crn: REAL_CRN, fiscal: REAL_FISCAL, total: 988 };
      }
      if (header.op === HDM_OP.LOGOUT) payload = {};
      const encrypted = encrypt3Des(Buffer.from(JSON.stringify(payload), "utf8"), key);
      socket.write(Buffer.concat([buildResponseHeader(200, encrypted.length), encrypted]));
      chunks.length = 0;
    });
  });
  const close = () =>
    new Promise<void>((resolve, reject) => {
      for (const socket of sockets) socket.destroy();
      server.close((err) => (err ? reject(err) : resolve()));
    });
  servers.push({ close });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    port: address.port,
    close,
  };
}

afterEach(async () => {
  while (opened.length) opened.pop()?.close();
  while (servers.length) {
    await servers.pop()?.close();
  }
});

describe("POS checkout requires a real ՀԴՄ confirmation", () => {
  it("sells nothing a day after the shop was closed for non-payment, and does not even call the printer", async () => {
    const db = tempDb();
    seedTillFixture(db);
    const closed = (hoursAgo: number) => db.setAccess({ state: "closed", until: "", closesAt: null, billNo: null, closedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() });
    const sell = () => executeFiscalSale({ db, cashierId: "cashier-1", input: { items: [milkLine(db)], paymentMethod: "cash", cashAmd: 988, cardAmd: 0 } as never });
    closed(25);
    await expect(sell()).rejects.toThrow("ACCESS_CLOSED");
    // последняя смена ещё идёт: доходит до настроек принтера
    closed(1);
    await expect(sell()).rejects.toThrow("HDM_NOT_CONFIGURED");
  });

  it("rejects checkout when ՀԴՄ IP is not configured, saves 0 receipts, and keeps the cart", async () => {
    const db = tempDb();
    seedTillFixture(db);
    db.saveSettings({ hdmHost: "", hdmPort: 1025, hdmPassword: "hdm-pass" });
    const cart = [milkLine(db)];
    db.saveHeldQueue(1, "cashier-1", cart);

    await expect(
      executeFiscalSale({
        db,
        cashierId: "cashier-1",
        input: { items: cart, paymentMethod: "cash", cashAmd: cart[0]!.lineTotalAmd, cardAmd: 0, tenderedAmd: 2000 },
        timeoutMs: 400,
      })
    ).rejects.toThrow("HDM_NOT_CONFIGURED");

    expect(db.listReceipts()).toHaveLength(0);
    expect(db.listPendingOutbox().some((e) => e.event_type === "SALE_COMPLETED")).toBe(false);
    expect(db.loadHeldQueue(1)?.items).toEqual(cart);
    expect(cartAfterFiscalCheckout(cart, "failed")).toEqual(cart);
  });

  it("rejects unreachable ՀԴՄ TCP, saves 0 receipts, returns no fake fiscal number, and keeps the cart", async () => {
    const db = tempDb();
    seedTillFixture(db);
    db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: 1, hdmPassword: "hdm-pass" });
    db.sqlite
      .prepare("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run("hdmSimulation", "true");
    const cart = [milkLine(db)];
    db.saveHeldQueue(1, "cashier-1", cart);

    let thrown: unknown;
    try {
      await executeFiscalSale({
        db,
        cashierId: "cashier-1",
        input: { items: cart, paymentMethod: "cash", cashAmd: cart[0]!.lineTotalAmd, cardAmd: 0, tenderedAmd: 2000 },
        timeoutMs: 400,
      });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(String((thrown as Error).message)).not.toMatch(/31008940/);
    expect(db.listReceipts()).toHaveLength(0);
    expect(db.listPendingOutbox().some((e) => e.event_type === "SALE_COMPLETED")).toBe(false);
    expect(db.loadHeldQueue(1)?.items[0]?.qty).toBe(2);
    expect(db.loadHeldQueue(1)?.items[0]?.discountPct).toBe(5);
    expect(cartAfterFiscalCheckout(cart, "failed")).toEqual(cart);
  });

  it("rejects a ՀԴՄ TCP timeout without saving a paid receipt or inventing a fiscal number", async () => {
    const db = tempDb();
    seedTillFixture(db);
    const mock = await startMockHdm({ hang: true });
    db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: mock.port, hdmPassword: "hdm-pass" });
    const cart = [milkLine(db)];
    db.saveHeldQueue(1, "cashier-1", cart);

    await expect(
      executeFiscalSale({
        db,
        cashierId: "cashier-1",
        input: { items: cart, paymentMethod: "cash", cashAmd: cart[0]!.lineTotalAmd, cardAmd: 0, tenderedAmd: 2000 },
        timeoutMs: 300,
      })
    ).rejects.toThrow(/timeout|ՀԴՄ/i);

    expect(db.listReceipts()).toHaveLength(0);
    expect(JSON.stringify(db.listReceipts())).not.toContain("31008940");
    expect(db.loadHeldQueue(1)?.items).toHaveLength(1);
  });

  it("succeeds only after a real ՀԴՄ TCP fiscal response, records that fiscal number, and clears the cart", async () => {
    const db = tempDb();
    seedTillFixture(db);
    const mock = await startMockHdm();
    db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: mock.port, hdmPassword: "hdm-pass" });
    const cart = [milkLine(db)];
    db.saveHeldQueue(1, "cashier-1", cart);

    const result = await executeFiscalSale({
      db,
      cashierId: "cashier-1",
      input: { items: cart, paymentMethod: "cash", cashAmd: cart[0]!.lineTotalAmd, cardAmd: 0, tenderedAmd: 2000 },
      timeoutMs: 3000,
    });

    expect(result.fiscal.crn).toBe(REAL_CRN);
    expect(result.fiscal.rseq).toBe(REAL_RSEQ);
    expect(result.fiscal.fiscal).toBe(REAL_FISCAL);
    expect(result.fiscal.crn).not.toBe("31008940");
    expect(db.listReceipts()).toHaveLength(1);
    expect(db.listReceipts()[0]?.hdmCrn).toBe(REAL_CRN);
    expect(db.listReceipts()[0]?.hdmRseq).toBe(REAL_RSEQ);
    expect(db.listReceipts()[0]?.hdmFiscal).toBe(REAL_FISCAL);
    expect(db.pendingOutboxCount()).toBeGreaterThan(0);

    const cleared = cartAfterFiscalCheckout(cart, "confirmed");
    db.saveHeldQueue(1, "cashier-1", cleared);
    expect(cleared).toEqual([]);
    expect(db.loadHeldQueue(1)?.items).toEqual([]);
    expect(successBannerAfterCartChange("paid · ՀԴՄ 44556677 · #501", [milkLine(db)])).toBeNull();
  });

  it("does not mark a sale paid when the ՀԴՄ TCP reply is missing rseq/fiscal", async () => {
    const db = tempDb();
    seedTillFixture(db);
    const mock = await startMockHdm({ salePayload: { total: 988 } });
    db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: mock.port, hdmPassword: "hdm-pass" });
    const cart = [milkLine(db)];
    db.saveHeldQueue(1, "cashier-1", cart);

    await expect(
      executeFiscalSale({
        db,
        cashierId: "cashier-1",
        input: { items: cart, paymentMethod: "cash", cashAmd: cart[0]!.lineTotalAmd, cardAmd: 0, tenderedAmd: 2000 },
        timeoutMs: 3000,
      })
    ).rejects.toThrow("HDM_MISSING_FISCAL");

    expect(db.listReceipts()).toHaveLength(0);
    expect(db.loadHeldQueue(1)?.items).toEqual(cart);
  });

  it("keeps production ՀԴՄ wiring free of simulation adapters", () => {
    const runtimeSrc = fs.readFileSync(path.resolve(__dirname, "../main/runtime.ts"), "utf8");
    const checkoutSrc = fs.readFileSync(path.resolve(__dirname, "../main/checkout.ts"), "utf8");
    const clientSrc = fs.readFileSync(path.resolve(__dirname, "../devices/hdm-client.ts"), "utf8");
    const uiSrc = fs.readFileSync(path.resolve(__dirname, "../renderer/App.tsx"), "utf8");
    for (const src of [runtimeSrc, checkoutSrc, clientSrc, uiSrc]) {
      expect(src).not.toMatch(/SimulatedHdmClient|hdmSimulation|31008940/);
    }
  });
});
