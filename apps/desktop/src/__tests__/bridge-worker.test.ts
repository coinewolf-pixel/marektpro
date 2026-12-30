import { EventEmitter } from "node:events";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeWorker, runBridgeJob, type BridgeJob } from "../main/bridge-worker";
import { openDatabase, type MarketProDb } from "../main/db";
import type { HdmClient } from "../devices/hdm-client";
import { seedTillFixture } from "./helpers";

const opened: MarketProDb[] = [];
function tempDb(): MarketProDb {
  const db = openDatabase({
    dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-bridge-")), "till.sqlite"),
    schemaPath: path.resolve(__dirname, "../../db/schema.sql"),
    classifiersDir: path.resolve(__dirname, "../../../../data/classifiers"),
  });
  opened.push(db);
  seedTillFixture(db);
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: 1025, hdmPassword: "x", cloudUrl: "https://cloud.test/", deviceId: "dev-1" });
  return db;
}
afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

function fakeHdm(printSale: HdmClient["printSale"]): HdmClient {
  return { printSale, logout: async () => undefined } as unknown as HdmClient;
}
const accepted = () => vi.fn(async () => ({ rseq: 7, crn: "52460200", fiscal: "51545678", total: 1040 }) as never);

const saleJob = (over: Partial<BridgeJob["payload"]> = {}): BridgeJob => ({
  id: "job-1",
  kind: "sale",
  userId: "cashier-1",
  payload: {
    lines: [{ productId: "milk-1", qty: 2, unitPriceAmd: 520, discountPct: 0 }],
    paymentMethod: "cash",
    cashAmd: 1040,
    expectedTotalAmd: 1040,
    partnerTin: null,
    ...over,
  },
});

describe("browser sale printed by the shop computer", () => {
  it("prints on the ՀԴՄ, stores the sale and returns the real fiscal number", async () => {
    const db = tempDb();
    const print = accepted();
    const outcome = await runBridgeJob({ db, getHdm: () => fakeHdm(print), job: saleJob() });
    expect(outcome).toMatchObject({ ok: true, result: { crn: "52460200", rseq: 7, fiscal: "51545678", totalAmd: 1040, cashAmd: 1040, cardAmd: 0 } });
    expect(db.listReceipts()).toHaveLength(1);
    expect(db.getProduct("milk-1")?.stockQty).toBe(46);
    expect(db.listPendingOutbox().some((e) => e.event_type === "SALE_COMPLETED" && e.idempotency_key === "job-1")).toBe(true);
  });

  it("does not print a second receipt for the same job", async () => {
    const db = tempDb();
    const print = accepted();
    const run = () => runBridgeJob({ db, getHdm: () => fakeHdm(print), job: saleJob() });
    await run();
    expect(await run()).toMatchObject({ ok: true, result: { fiscal: "51545678" } });
    expect(print).toHaveBeenCalledTimes(1);
    expect(db.listReceipts()).toHaveLength(1);
  });

  it("splits a mixed payment and passes the ՀԴՄ refusal back without saving a sale", async () => {
    const db = tempDb();
    const print = vi.fn(async () => {
      throw new Error("ՀԴՄ response code 188 tried: v0[cash=40 card=1000]");
    });
    const outcome = await runBridgeJob({ db, getHdm: () => fakeHdm(print as never), job: saleJob({ paymentMethod: "mixed", cashAmd: 40 }) });
    expect(print).toHaveBeenCalledWith(expect.objectContaining({ paidAmount: 40, paidAmountCard: 1000 }));
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("188");
    expect(db.listReceipts()).toHaveLength(0);
  });

  it("never charges the whole receipt to the card when the cash part is empty or covers everything", async () => {
    const db = tempDb();
    const print = accepted();
    for (const cashAmd of [0, 1040, 5000]) {
      const outcome = await runBridgeJob({ db, getHdm: () => fakeHdm(print), job: saleJob({ paymentMethod: "mixed", cashAmd }) });
      expect(outcome).toEqual({ ok: false, error: "MIXED_SPLIT" });
    }
    expect(print).not.toHaveBeenCalled();
    expect(db.listReceipts()).toHaveLength(0);
  });

  it("refuses goods this computer has not synced yet", async () => {
    const db = tempDb();
    const outcome = await runBridgeJob({
      db,
      getHdm: () => fakeHdm(accepted()),
      job: saleJob({ lines: [{ productId: "nope", qty: 1, unitPriceAmd: 1, discountPct: 0 }] }),
    });
    expect(outcome).toEqual({ ok: false, error: "PRODUCT_NOT_SYNCED" });
  });

  it("asks the cloud for a job, prints it and reports the result", async () => {
    const db = tempDb();
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(url.endsWith("/next") ? { job: saleJob() } : { accepted: true }), { status: 200 });
    });
    const afterSale = vi.fn();
    const worker = new BridgeWorker({ db, getHdm: () => fakeHdm(accepted()), version: "0.1.99", afterSale, fetchImpl: fetchImpl as never });
    expect(await worker.step()).toBe(0);
    expect(calls[0]).toMatchObject({ url: "https://cloud.test/api/bridge/next", body: { terminalId: "till-1", deviceId: "dev-1", shiftOpen: true, hdmConfigured: true } });
    expect(calls[1]).toMatchObject({ url: "https://cloud.test/api/bridge/result", body: { jobId: "job-1", ok: true, result: { fiscal: "51545678" } } });
    expect(afterSale).toHaveBeenCalledOnce();
  });

  it("tells the site it can reach the tax service and keeps taking receipts meanwhile", async () => {
    const db = tempDb();
    let first = true;
    const asked: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.endsWith("/tunnel")) {
        asked.push(body);
        return new Response(JSON.stringify({ data: "", closed: true }), { status: 200 });
      }
      if (url.endsWith("/next")) {
        expect(body.tunnel).toBe(true);
        const job = first ? { id: "t1", kind: "tunnel", userId: "", payload: { tunnelId: "t1" } } : saleJob();
        first = false;
        return new Response(JSON.stringify({ job }), { status: 200 });
      }
      return new Response(JSON.stringify({ accepted: true }), { status: 200 });
    });
    const socket = Object.assign(new EventEmitter(), { write: vi.fn(), destroy: vi.fn() });
    const connect = vi.spyOn(net, "connect").mockReturnValue(socket as never);
    const print = vi.fn();
    const worker = new BridgeWorker({ db, getHdm: () => fakeHdm(accepted()), version: "0.1.99", afterSale: print, fetchImpl: fetchImpl as never });
    expect(await worker.step()).toBe(0);
    expect(await worker.step()).toBe(0);
    expect(print).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(asked[0]).toMatchObject({ terminalId: "till-1", tunnelId: "t1", action: "read" }));
    expect(connect).toHaveBeenCalledWith({ host: "ews.taxservice.am", port: 443 });
    await vi.waitFor(() => expect(socket.destroy).toHaveBeenCalled());
    connect.mockRestore();
  });

  it("backs off when the server is old or unreachable", async () => {
    const db = tempDb();
    const make = (fetchImpl: unknown) => new BridgeWorker({ db, getHdm: () => fakeHdm(accepted()), version: "", fetchImpl: fetchImpl as never });
    expect(await make(async () => new Response("", { status: 404 })).step()).toBeGreaterThan(60_000);
    expect(await make(async () => { throw new Error("offline"); }).step()).toBeGreaterThanOrEqual(2_000);
  });
});
