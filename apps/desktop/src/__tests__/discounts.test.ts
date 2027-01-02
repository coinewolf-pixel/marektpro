import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_DISCOUNTS, type Discounts } from "@marketpro/shared";
import { executeFiscalSale } from "../main/checkout";
import { openDatabase, type MarketProDb } from "../main/db";
import { SyncWorker } from "../main/sync-worker";
import type { CartLine } from "../shared/types";
import { seedTillFixture } from "./helpers";

let db: MarketProDb;
const discounts: Discounts = {
  ...NO_DISCOUNTS, version: "v1", cashierMax: 5, newCardPct: 3,
  customers: [{ id: "c1", name: "Анна", phone: "077 123456", code: "CARD-7", pct: 10 }],
};
const sent = (type: string) => (db.sqlite.prepare("SELECT payload_json FROM outbox_events WHERE event_type = ? ORDER BY rowid").all(type) as Array<{ payload_json: string }>).map((row) => JSON.parse(row.payload_json));

beforeEach(() => {
  db = openDatabase({ dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-disc-")), "till.sqlite"), schemaPath: path.resolve(__dirname, "../../db/schema.sql") });
  seedTillFixture(db);
  db.replaceStaff([
    { id: "cashier-1", nameHy: "Գանձապահ", nameRu: "Кассир", role: "cashier", pinHash: null },
    { id: "owner-1", nameHy: "Սեփականատեր", nameRu: "Владелец", role: "owner", pinHash: null },
  ]);
  db.saveSettings({ hdmHost: "192.168.1.50", hdmPort: 1025 });
  if (!db.getOpenShift()) db.openShift("cashier-1", 0);
});
afterEach(() => db.close());

const line = (more: Partial<CartLine> = {}): CartLine => {
  const product = db.listProducts()[0]!;
  return { productId: product.id, sku: product.sku, nameHy: product.nameHy, nameRu: product.nameRu, adgCode: product.adgCode, dep: product.dep, unit: product.unit, qty: 2, unitPriceAmd: 500, discountPct: 0, lineTotalAmd: 1000, ...more };
};
const sell = async (items: CartLine[], cashierId = "cashier-1", customerId: string | null = null) => {
  const printSale = vi.fn(async () => ({ rseq: 1, crn: "31000000", fiscal: "F1", total: undefined }));
  const sale = await executeFiscalSale({ db, cashierId, hdm: { printSale, logout: vi.fn(async () => undefined) } as never, input: { items, paymentMethod: "cash", cashAmd: 0, cardAmd: 0, tenderedAmd: 0, customerId } });
  return { sale, printed: printSale.mock.calls[0]! as unknown as [{ paidAmount: number; items: Array<{ discount?: number; discountType?: number }> }] };
};

describe("discounts on the till", () => {
  it("prints the automatic discount on the ՀԴՄ and tells the cabinet whose card it was", async () => {
    db.saveDiscounts(discounts);
    const { sale, printed } = await sell([line({ discountPct: 10, discountBy: "card" })], "cashier-1", "c1");
    expect(sale.receipt.totalAmd).toBe(900);
    expect(printed[0]).toMatchObject({ paidAmount: 900, items: [{ discount: 10, discountType: 1 }] });
    expect(sent("SALE_COMPLETED")[0]).toMatchObject({ customerId: "c1", totalAmd: 900, items: [{ discountAmd: 100, discountBy: "card" }] });
  });

  it("stops a discount above the cashier's limit and any discount on tobacco before the ՀԴՄ", async () => {
    // владелец ничего не разрешал: кассир не может поставить и процента, владелец может
    await expect(sell([line({ discountPct: 1, discountBy: "manual" })])).rejects.toThrow("DISCOUNT_LIMIT");
    expect((await sell([line({ discountPct: 1, discountBy: "manual" })], "owner-1")).sale.receipt.totalAmd).toBe(990);
    db.saveDiscounts(discounts);
    await expect(sell([line({ discountPct: 6, discountBy: "manual" })])).rejects.toThrow("DISCOUNT_LIMIT");
    await expect(sell([line({ discountPct: 6 })])).rejects.toThrow("DISCOUNT_LIMIT");
    expect((await sell([line({ discountPct: 5, discountBy: "manual" })])).sale.receipt.totalAmd).toBe(950);
    expect((await sell([line({ discountPct: 50, discountBy: "manual" })], "owner-1")).sale.receipt.totalAmd).toBe(500);
    const camel = db.upsertProduct({ sku: "CAMEL", nameHy: "Camel", nameRu: "Camel", adgCode: "2402", dep: 1, unit: "հատ", salePriceAmd: 900, barcodes: [] });
    await expect(sell([line({ productId: camel.id, adgCode: "2402", discountPct: 1, discountBy: "manual" })], "owner-1")).rejects.toThrow("DISCOUNT_TOBACCO");
  });

  it("issues a card without internet, once per phone", () => {
    expect(() => db.issueCard({ name: "Карен", phone: "099111222", code: "" })).toThrow("Forbidden");
    db.saveDiscounts(discounts);
    db.actor = { id: "cashier-1", name: "Գանձապահ" };
    const card = db.issueCard({ name: " Карен ", phone: "099 111 222", code: "" });
    expect(card).toMatchObject({ name: "Карен", pct: 3 });
    expect(db.discounts().customers.map((c) => c.name)).toEqual(["Анна", "Карен"]);
    expect(sent("CUSTOMER_SAVED")).toMatchObject([{ id: card.id, name: "Карен", phone: "099 111 222", by: { id: "cashier-1" } }]);
    expect(() => db.issueCard({ name: "Другой", phone: "+37499111222", code: "" })).toThrow("CARD_TAKEN Карен");
    expect(() => db.issueCard({ name: "Другой", phone: "", code: "card-7" })).toThrow("CARD_TAKEN Анна");
    expect(() => db.issueCard({ name: "Другой", phone: "", code: "" })).toThrow("CARD_EMPTY");
  });

  it("downloads the rules only when they changed", async () => {
    const asked: string[] = [];
    const answers: Array<Discounts | null> = [discounts, null];
    const fetchImpl = (async (url: string) => {
      if (url.includes("/sync/pull") && !url.includes("probe")) {
        asked.push(new URL(url).searchParams.get("discounts")!);
        return new Response(JSON.stringify({ products: [], discounts: answers.shift() ?? null }));
      }
      return new Response(JSON.stringify({ features: [], acceptedKeys: [], duplicateKeys: [] }));
    }) as unknown as typeof fetch;
    db.saveSettings({ cloudUrl: "https://x.test", apiToken: "t", storeId: "s", terminalId: "till", deviceId: "d", branchId: "b" } as never);
    const worker = new SyncWorker({ db, getSettings: () => db.getSettings(), fetchImpl });
    await worker.syncNow();
    await worker.syncNow();
    expect(asked).toEqual(["", "v1"]);
    expect(db.discounts().customers).toHaveLength(1);
  });
});
