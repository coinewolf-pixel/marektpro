import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { orderPaid, type OrderDraft, type ShopOrder } from "@marketpro/shared";
import { TcpHdmClient } from "../devices/hdm-client";
import { executeAdvance, executeFiscalReturn, executeFiscalSale, hdmConfigFromSettings, returnAdvances } from "../main/checkout";
import { openDatabase, type MarketProDb } from "../main/db";
import { recheckPending, resolvePending } from "../main/fiscal";
import type { CartLine, CheckoutInput } from "../shared/types";
import { FAKE_CRN, FakeHdm, type FakeHdmOptions } from "./fake-hdm";
import { seedTillFixture } from "./helpers";

let db: MarketProDb;
let file: string;
let hdm: FakeHdm;
let client: TcpHdmClient;
const open = () => openDatabase({ dbPath: file, schemaPath: path.resolve(__dirname, "../../db/schema.sql"), classifiersDir: path.resolve(__dirname, "../../../../data/classifiers") });

async function connect(options: FakeHdmOptions = {}) {
  await hdm?.stop().catch(() => undefined);
  client?.dispose();
  hdm = await new FakeHdm(options).start();
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: hdm.port, hdmPassword: "hdm-pass" });
  client = new TcpHdmClient({ ...hdmConfigFromSettings(db.getSettings(), 1500), keepAlive: true });
}

beforeEach(async () => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-orders-")), "till.sqlite");
  db = open();
  seedTillFixture(db);
  db.upsertProduct({ id: "cake", sku: "CAKE", nameHy: "Տորթ", nameRu: "Торт", adgCode: "1905", dep: 1, unit: "հատ", salePriceAmd: 12000, costPriceAmd: 5000, stockQty: 3, barcodes: [] });
  await connect();
});
afterEach(async () => {
  client.dispose();
  await hdm.stop();
  db.close();
});

const draft = (more: Partial<OrderDraft> = {}): OrderDraft => ({ name: "Անի", phone: "091 112233", dueOn: "2027-01-09", dueTime: "15:00", note: "«Շնորհավոր»", lines: [{ productId: "cake", nameHy: "Տորթ", nameRu: "Торт", unit: "հատ", qty: 1, unitPriceAmd: 12000, discountPct: 0 }], ...more });
const cart = (order: ShopOrder): CartLine[] => order.lines.map((l) => ({ ...l, sku: "CAKE", adgCode: "1905", dep: 1, lineTotalAmd: l.qty * l.unitPriceAmd }));
const advance = (orderId: string, amountAmd: number, method: "cash" | "card" = "cash") => executeAdvance({ db, cashierId: "cashier-1", hdm: client, input: { orderId, amountAmd, method } });
const give = (order: ShopOrder, paymentMethod: CheckoutInput["paymentMethod"] = "cash", items = cart(order), cashAmd = 0, cardAmd = 0) =>
  executeFiscalSale({ db, cashierId: "cashier-1", hdm: client, input: { items, paymentMethod, cashAmd, cardAmd, tenderedAmd: 0, orderId: order.id } });
const printed = () => hdm.requests.filter((r) => r.op === HDM_OP.SALE_RECEIPT && r.code === 200).map((r) => r.body);
const events = (type: string) => db.listPendingOutbox(200).filter((e) => e.event_type === type).map((e) => JSON.parse(e.payload_json));
const totals = () => db.shiftTotals(db.getOpenShift()!.id);

describe("cake to order with an advance", () => {
  it("prints the advance at once, takes the rest when the cake is given out, and counts the sale once", async () => {
    const order = db.saveOrder(draft(), "Աննա");
    const taken = await advance(order.id, 5000);
    expect(printed()).toMatchObject([{ mode: 3, paidAmount: 5000, paidAmountCard: 0, partialAmount: 0, prePaymentAmount: 0, items: [] }]);
    expect(taken.receipt).toMatchObject({ type: "advance", totalAmd: 5000, cashAmd: 5000, orderId: order.id, items: [] });
    expect(orderPaid(taken.order)).toBe(5000);
    // деньги в ящике есть, продажи ещё нет, торт на месте
    expect(totals()).toMatchObject({ salesCount: 0, salesAmd: 0, advancesCount: 1, advancesCashAmd: 5000, expectedCashAmd: 25000 });
    expect(db.getProduct("cake")!.stockQty).toBe(3);
    const { receipt, changeAmd } = await give(taken.order);
    expect(printed()[1]).toMatchObject({ mode: 2, paidAmount: 7000, paidAmountCard: 0, prePaymentAmount: 5000, items: [{ adgCode: "1905", price: 12000 }] });
    expect([receipt.totalAmd, receipt.cashAmd, receipt.prepaidAmd, changeAmd]).toEqual([12000, 7000, 5000, 0]);
    expect(db.getOrder(order.id)).toMatchObject({ status: "done", receiptId: receipt.id });
    expect(totals()).toMatchObject({ salesCount: 1, salesAmd: 12000, cashSalesAmd: 7000, expectedCashAmd: 32000 });
    expect(db.getProduct("cake")!.stockQty).toBe(2);
    expect(events("ADVANCE_COMPLETED")).toMatchObject([{ orderId: order.id, cashAmd: 5000, fiscal: { crn: FAKE_CRN } }]);
    expect(events("SALE_COMPLETED")).toMatchObject([{ orderId: order.id, prepaidAmd: 5000, totalAmd: 12000, cashAmd: 7000 }]);
    await expect(give(taken.order)).rejects.toThrow("ORDER_CLOSED");
    await expect(advance(order.id, 100)).rejects.toThrow("ORDER_CLOSED");
  });

  it("gives out a fully paid order without taking money, and splits the rest between cash and card", async () => {
    const full = db.saveOrder(draft(), "Աննա");
    await advance(full.id, 7000);
    await advance(full.id, 5000, "card");
    const { receipt } = await give(db.getOrder(full.id)!);
    expect(printed().at(-1)).toMatchObject({ paidAmount: 0, paidAmountCard: 0, prePaymentAmount: 12000 });
    expect([receipt.cashAmd, receipt.cardAmd, receipt.prepaidAmd]).toEqual([0, 0, 12000]);
    const part = db.saveOrder(draft(), "Աննա");
    await advance(part.id, 2000, "card");
    await give(db.getOrder(part.id)!, "mixed", cart(part), 4000, 6000);
    expect(printed().at(-1)).toMatchObject({ paidAmount: 4000, paidAmountCard: 6000, prePaymentAmount: 2000 });
  });

  it("never takes more than the order costs and never loses an advance that is too big", async () => {
    const order = db.saveOrder(draft(), "Աննա");
    for (const wrong of [0, -5, 12001, Number.NaN]) await expect(advance(order.id, wrong)).rejects.toThrow("ADVANCE_AMOUNT");
    await advance(order.id, 12000);
    await expect(advance(order.id, 1)).rejects.toThrow("ADVANCE_AMOUNT");
    await expect(give(order, "cash", [{ ...cart(order)[0]!, unitPriceAmd: 10000, lineTotalAmd: 10000 }])).rejects.toThrow("ORDER_OVERPAID");
    expect(() => db.cancelOrder(order.id)).toThrow("ORDER_HAS_ADVANCE");
    expect(hdm.sales).toHaveLength(0);
  });

  it("returns every advance by its own receipt and only then lets the order be canceled", async () => {
    const order = db.saveOrder(draft(), "Աննա");
    await advance(order.id, 3000);
    await advance(order.id, 2000, "card");
    const { order: empty } = await returnAdvances({ db, orderId: order.id, hdm: client });
    expect(orderPaid(empty)).toBe(0);
    expect(hdm.receipts.filter((r) => r.type === "return").map((r) => [r.total, r.cash, r.card])).toEqual([[3000, 3000, 0], [2000, 0, 2000]]);
    expect(totals()).toMatchObject({ advancesCashAmd: 0, advancesCardAmd: 0, expectedCashAmd: 20000, returnsCount: 0 });
    expect(db.cancelOrder(order.id).status).toBe("canceled");
    expect(events("ADVANCE_RETURNED")).toHaveLength(2);
  });

  it("takes the whole sale back, after which the advance belongs to the order again", async () => {
    const order = db.saveOrder(draft(), "Աննա");
    await advance(order.id, 5000);
    const { receipt } = await give(db.getOrder(order.id)!);
    const back = (quantity: number) => executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity }] } });
    await expect(back(0.5)).rejects.toThrow("RETURN_WHOLE_ONLY");
    expect(await back(1)).toMatchObject({ type: "return", totalAmd: 12000, cashAmd: 7000, prepaidAmd: 5000 });
    expect(db.getOrder(order.id)).toMatchObject({ status: "open", receiptId: null });
    expect(totals().expectedCashAmd).toBe(25000);
    await returnAdvances({ db, orderId: order.id, hdm: client });
    expect(totals().expectedCashAmd).toBe(20000);
  });

  it("works with a device that wants null instead of an empty list, and asks it after a lost answer", async () => {
    await connect({ wantsNullItems: true });
    const order = db.saveOrder(draft(), "Աննա");
    await advance(order.id, 1000);
    expect(hdm.requests.filter((r) => r.op === HDM_OP.SALE_RECEIPT).map((r) => [r.body.items, r.code])).toEqual([[[], 187], [null, 200]]);
    hdm.dropAfterPrint = true;
    const second = await advance(order.id, 2000);
    expect(orderPaid(second.order)).toBe(3000);
    expect(hdm.receipts).toHaveLength(2);
    expect(db.listPendingFiscal(true)).toEqual([]);
  });

  it("does not take a sale of the same sum for the advance, and lets the cashier answer from the paper", async () => {
    const order = db.saveOrder(draft(), "Աննա");
    await advance(order.id, 100);
    hdm.dropAfterPrint = true;
    hdm.lookupCode = 174;
    await expect(advance(order.id, 2000, "card")).rejects.toThrow("HDM_UNCONFIRMED");
    hdm.lookupCode = 0;
    const [job] = db.listPendingFiscal();
    expect(job).toMatchObject({ kind: "advance", totalAmd: 2000 });
    hdm.receipts.at(-1)!.saleType = "0";
    expect((await recheckPending(db, client)).left).toHaveLength(1);
    expect(resolvePending(db, job!.id, hdm.receipts.at(-1)!.rseq)).toMatchObject({ type: "advance", cardAmd: 2000 });
    expect(orderPaid(db.getOrder(order.id)!)).toBe(2100);
  });
});

describe("orders on the till", () => {
  it("refuses an order nobody can fulfil and keeps the advance when the order is edited", async () => {
    for (const [wrong, code] of [[{ name: " " }, "ORDER_NAME"], [{ dueOn: "завтра" }, "ORDER_DAY"], [{ lines: [] }, "ORDER_LINES"], [{ lines: [{ ...draft().lines[0]!, qty: 0 }] }, "ORDER_LINES"]] as Array<[Partial<OrderDraft>, string]>) expect(() => db.saveOrder(draft(wrong), "x")).toThrow(code);
    const order = db.saveOrder(draft({ dueTime: "99:99" }), "Աննա");
    expect([order.dueTime, order.totalAmd]).toEqual(["", 12000]);
    await advance(order.id, 1000);
    const edited = db.saveOrder(draft({ id: order.id, note: "40", dueOn: "2027-01-10" }), "Կարեն");
    expect(edited).toMatchObject({ id: order.id, note: "40", author: "Աննա", dueOn: "2027-01-10" });
    expect(orderPaid(edited)).toBe(1000);
    expect(events("ORDER_SAVED").map((e) => "advances" in e.order)).toEqual([false, false]);
  });

  it("takes the list of the cabinet but keeps its own changes until they are sent", () => {
    const mine = db.saveOrder(draft(), "Աննա");
    const theirs: ShopOrder = { ...mine, id: "other", name: "Կարեն" };
    db.applyOrders({ debts: {}, enabled: true, version: "v1", list: [theirs, { ...mine, name: "старое" }] });
    expect(db.orders()).toMatchObject({ enabled: true, version: "" });
    expect(db.orders().list.map((o) => o.name).sort()).toEqual(["Անի", "Կարեն"]);
    db.markOutboxSynced(db.listPendingOutbox(50).map((e) => e.idempotency_key));
    db.applyOrders({ debts: {}, enabled: true, version: "v2", list: [theirs, { ...mine, name: "новое" }, { ...theirs, id: "old", status: "done", updatedAt: "2026-01-01T00:00:00.000Z" }] });
    expect([db.orders().version, db.orders().list.map((o) => o.name).sort()]).toEqual(["v2", ["новое", "Կարեն"]]);
    db.applyOrders({ debts: {}, enabled: false, version: "v3", list: [] });
    expect(db.orders()).toEqual({ debts: {}, enabled: false, version: "v3", list: [] });
  });

  it("opens a base of the previous version and keeps its receipts", async () => {
    const { receipt } = await executeFiscalSale({ db, cashierId: "cashier-1", hdm: client, input: { items: [{ ...cart(db.saveOrder(draft(), "x"))[0]! }], paymentMethod: "cash", cashAmd: 0, cardAmd: 0, tenderedAmd: 0 } });
    db.sqlite.exec("ALTER TABLE receipts DROP COLUMN prepaid_amd; ALTER TABLE receipts DROP COLUMN order_id");
    db.close();
    db = open();
    expect(db.getReceipt(receipt.id)).toMatchObject({ totalAmd: 12000, prepaidAmd: 0, orderId: null });
  });
});
