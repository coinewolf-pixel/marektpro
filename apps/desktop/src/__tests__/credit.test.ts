import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { NO_DISCOUNTS } from "@marketpro/shared";
import { TcpHdmClient } from "../devices/hdm-client";
import { executeFiscalReturn, executeFiscalSale, hdmConfigFromSettings, payDebt, returnDebtPayment } from "../main/checkout";
import { openDatabase, type MarketProDb } from "../main/db";
import type { CartLine, CheckoutInput } from "../shared/types";
import { FakeHdm } from "./fake-hdm";
import { seedTillFixture } from "./helpers";

let db: MarketProDb;
let hdm: FakeHdm;
let client: TcpHdmClient;

beforeEach(async () => {
  db = openDatabase({ dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-credit-")), "till.sqlite"), schemaPath: path.resolve(__dirname, "../../db/schema.sql"), classifiersDir: path.resolve(__dirname, "../../../../data/classifiers") });
  seedTillFixture(db);
  db.upsertProduct({ id: "bread", sku: "BREAD", nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", dep: 1, unit: "հատ", salePriceAmd: 300, costPriceAmd: 100, stockQty: 100, barcodes: [] });
  const card = { phone: "", code: "", pct: 0 };
  db.saveDiscounts({ ...NO_DISCOUNTS, version: "1", customers: [{ ...card, id: "shop", name: "Խանութ", creditLimitAmd: 10000 }, { ...card, id: "guest", name: "Անի" }] });
  hdm = await new FakeHdm().start();
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: hdm.port, hdmPassword: "hdm-pass" });
  client = new TcpHdmClient({ ...hdmConfigFromSettings(db.getSettings(), 1500), keepAlive: true });
});
afterEach(async () => {
  client.dispose();
  await hdm.stop();
  db.close();
});

const line = (qty: number): CartLine => ({ productId: "bread", sku: "BREAD", nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", dep: 1, unit: "հատ", qty, unitPriceAmd: 300, discountPct: 0, lineTotalAmd: qty * 300 });
const sell = (qty: number, creditAmd: number, customerId: string | null = "shop", more: Partial<CheckoutInput> = {}) =>
  executeFiscalSale({ db, cashierId: "cashier-1", hdm: client, input: { items: [line(qty)], paymentMethod: "credit", cashAmd: 0, cardAmd: 0, tenderedAmd: 0, creditAmd, customerId, ...more } });
const pay = (amountAmd: number, method: "cash" | "card" = "cash") => payDebt({ db, cashierId: "cashier-1", hdm: client, input: { customerId: "shop", method, amountAmd } });
const back = (id: string, quantity: number) => executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: id, items: [{ rpid: 0, quantity }] } });
const printed = () => hdm.requests.filter((r) => r.op === HDM_OP.SALE_RECEIPT && r.code === 200).map((r) => r.body);
const debt = () => db.orders().debts.shop ?? 0;
const events = (type: string) => db.listPendingOutbox(200).filter((e) => e.event_type === type).map((e) => JSON.parse(e.payload_json));
const totals = () => db.shiftTotals(db.getOpenShift()!.id);

describe("sale on credit", () => {
  it("prints the whole sale when the bread leaves and a separate receipt when the shop pays", async () => {
    const { receipt } = await sell(20, 5000);
    expect(printed()[0]).toMatchObject({ mode: 2, paidAmount: 1000, paidAmountCard: 0, prePaymentAmount: 5000 });
    expect([receipt.totalAmd, receipt.cashAmd, receipt.creditAmd, receipt.prepaidAmd, receipt.customerId]).toEqual([6000, 1000, 5000, 0, "shop"]);
    expect([debt(), totals().salesAmd, totals().cashSalesAmd, totals().expectedCashAmd]).toEqual([5000, 6000, 1000, 21000]);
    await pay(2000);
    await pay(3000, "card");
    expect(printed().slice(1)).toMatchObject([{ mode: 3, paidAmount: 2000, paidAmountCard: 0, items: [] }, { mode: 3, paidAmount: 0, paidAmountCard: 3000 }]);
    expect([debt(), totals().salesAmd, totals().expectedCashAmd, totals().advancesCardAmd]).toEqual([0, 6000, 23000, 3000]);
    expect(events("SALE_COMPLETED")).toMatchObject([{ customerId: "shop", creditAmd: 5000, cashAmd: 1000, totalAmd: 6000 }]);
    expect(events("ADVANCE_COMPLETED")).toMatchObject([{ orderId: null, customerId: "shop", cashAmd: 2000 }, { orderId: null, customerId: "shop", cardAmd: 3000 }]);
  });

  it("sells on credit only to those the owner allowed, and only up to the limit", async () => {
    await expect(sell(1, 300, "guest")).rejects.toThrow("CREDIT_OFF");
    await expect(sell(1, 300, null)).rejects.toThrow("CREDIT_OFF");
    await sell(20, 6000);
    await expect(sell(14, 4200)).rejects.toThrow("CREDIT_LIMIT");
    for (const wrong of [0, -5, 301, Number.NaN]) await expect(sell(1, wrong), String(wrong)).rejects.toThrow("PAYMENT");
    await sell(13, 3900);
    expect(debt()).toBe(9900);
    for (const wrong of [0, 9901, Number.NaN]) await expect(pay(wrong)).rejects.toThrow("CREDIT_AMOUNT");
    expect(hdm.sales).toHaveLength(2);
  });

  it("takes unsold bread back from the debt first, and gives money only for what was paid", async () => {
    const { receipt } = await sell(20, 5000);
    const first = await back(receipt.id, 10);
    expect([first.totalAmd, first.cashAmd, first.creditAmd, debt()]).toEqual([3000, 0, 3000, 2000]);
    expect(hdm.requests.at(-1)!.op === HDM_OP.RETURN_RECEIPT ? hdm.requests.at(-1)!.body : hdm.requests.filter((r) => r.op === HDM_OP.RETURN_RECEIPT).at(-1)!.body).toMatchObject({ cashAmountForReturn: 0, cardAmountForReturn: 0, prePaymentAmountForReturn: 3000 });
    const second = await back(receipt.id, 10);
    expect([second.totalAmd, second.cashAmd, second.creditAmd, debt()]).toEqual([3000, 1000, 2000, 0]);
    expect(totals().expectedCashAmd).toBe(20000);
    expect(events("RETURN_COMPLETED").map((e) => e.creditAmd)).toEqual([3000, 2000]);
  });

  it("keeps what the shop paid over its debt and counts it next time", async () => {
    const { receipt } = await sell(10, 3000);
    await pay(3000);
    await back(receipt.id, 10);
    expect(debt()).toBe(-3000);
    await sell(20, 6000);
    expect(debt()).toBe(3000);
  });

  it("undoes a payment taken by mistake once", async () => {
    await sell(10, 3000);
    const paid = await pay(3000);
    await returnDebtPayment({ db, receiptId: paid.id, hdm: client });
    expect([debt(), totals().expectedCashAmd]).toEqual([3000, 20000]);
    await expect(returnDebtPayment({ db, receiptId: paid.id, hdm: client })).rejects.toThrow("CREDIT_RETURNED");
    expect(events("ADVANCE_RETURNED")).toMatchObject([{ orderId: null, customerId: "shop", originalReceiptId: paid.id }]);
  });

  it("does not lose its own sale when the cabinet sends an older debt", async () => {
    await sell(10, 3000);
    db.applyOrders({ enabled: false, version: "v1", list: [], debts: { shop: 500, other: 700 } });
    expect(db.orders()).toMatchObject({ version: "", debts: { shop: 3000, other: 700 } });
    db.markOutboxSynced(db.listPendingOutbox(50).map((e) => e.idempotency_key));
    db.applyOrders({ enabled: false, version: "v2", list: [], debts: { shop: 3500 } });
    expect(db.orders()).toMatchObject({ version: "v2", debts: { shop: 3500 } });
  });
});
