import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";
import { SyncWorker } from "../main/sync-worker";
import { lineTotalAmd } from "../shared/money";
import { seedTillFixture } from "./helpers";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-sync-"));
  const db = openDatabase({ dbPath: path.join(dir, "till.sqlite"), schemaPath });
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

describe("Sync worker", () => {
  it("pushes pending outbox events and treats duplicate idempotency keys as synced", async () => {
    const db = tempDb();
    seedTillFixture(db);
    db.saveSettings({ cloudUrl: "https://cloud.example", apiToken: "tok" });
    const milk = db.listProducts().find((p) => p.sku === "MILK-1L")!;
    db.checkoutSale({
      cashierId: "cashier-1",
      items: [
        {
          productId: milk.id,
          sku: milk.sku,
          nameHy: milk.nameHy,
          nameRu: milk.nameRu,
          adgCode: milk.adgCode,
          dep: 1,
          unit: milk.unit,
          qty: 1,
          unitPriceAmd: milk.salePriceAmd,
          discountPct: 0,
          lineTotalAmd: lineTotalAmd(1, milk.salePriceAmd, 0),
        },
      ],
      cashAmd: milk.salePriceAmd,
      cardAmd: 0,
      useExtPOS: false,
      fiscal: { rseq: 1, crn: "31008940", fiscal: "1" },
    });

    const saleEvent = db.listPendingOutbox().find((e) => e.event_type === "SALE_COMPLETED")!;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/sync/push")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { events: Array<{ idempotencyKey: string }> };
        expect((init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
        return new Response(
          JSON.stringify({
            acceptedKeys: [],
            duplicateKeys: body.events.map((e) => e.idempotencyKey),
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/sync/bind")) {
        return new Response(
          JSON.stringify({
            store: { id: "store-1", publicId: "MP-ST-TEST" },
            terminal: { id: "till-1", publicId: "MP-TM-TEST", bindToken: "bind", branchId: "br-1" },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/sync/pull")) {
        return new Response(JSON.stringify({ products: [] }), { status: 200 });
      }
      return new Response("ok", { status: 200 });
    };

    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl, intervalMs: 60_000 });
    const status = await worker.syncNow();
    expect(status.online).toBe(true);
    const remaining = db.listPendingOutbox().filter((e) => e.idempotency_key === saleEvent.idempotency_key);
    expect(remaining).toHaveLength(0);
  });

  it("does not throw when the cloud is unreachable so checkout can stay offline", async () => {
    const db = tempDb();
    seedTillFixture(db);
    db.saveSettings({ cloudUrl: "https://offline.example" });
    const fetchImpl: typeof fetch = async () => {
      throw new Error("network down");
    };
    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl });
    const status = await worker.syncNow();
    expect(status.online).toBe(false);
    expect(db.getOpenShift()).not.toBeNull();
  });
});
