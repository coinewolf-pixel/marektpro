import path from "node:path";
import { orderPaid, type ShopOrder } from "@marketpro/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as me } from "../../app/api/auth/me/route";
import { GET as discounts } from "../../app/api/discounts/route";
import { GET, POST } from "../../app/api/orders/route";
import { adminUpdateStore } from "../admin";
import { customerDebts, debtHistory } from "../customer-debts";
import { cancelOrder, listOrders, saveOrder } from "../customer-orders";
import { deleteCustomer, discountsPage, saveCustomer, tillDiscounts } from "../discounts";
import { addStaff, createBranch, getSettingsBundle, ingestSyncEvents, listReceipts, listShifts, listStoreBranches, pullCatalog, registerStore, updateSettings, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addDays, dayOf } from "../period";
import { listRecipes, saveRecipe } from "../production";
import { salesReport } from "../reports";
import { signSession } from "../session";
import { adminDeleteStore } from "../store-delete";

const TODAY = dayOf(Date.now());
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
let seq = 0;

/** Кондитерская с открытой сменой: торт за 12 000. */
async function shop(industries = ["bakery"]) {
  const n = ++seq;
  const storeName = `Cake ${n}`;
  const reg = await registerStore({ storeName, ownerName: "Աննա", phone: `0776${String(n).padStart(5, "0")}`, email: `cake${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  await adminUpdateStore(storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 } as never);
  await updateSettings(storeId, { industries });
  const main = (await listStoreBranches(storeId))[0]!;
  const cake = await upsertProduct(storeId, { sku: "CAKE", nameHy: "Տորթ", nameRu: "Торт", adgCode: "1905", unit: "հատ", salePriceAmd: 12000, barcodes: [] } as never);
  let key = 0;
  const send = (eventType: string, payload: object) =>
    ingestSyncEvents(storeId, [{ id: `${storeId}-${++key}`, idempotencyKey: `${storeId}-${key}`, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null } as never]);
  const shiftId = `${storeId}-sh`;
  await send("SHIFT_OPENED", { shiftId, cashierId: reg.user.id, openingCashAmd: 1000, openedAt: at(300) });
  const order = (more: Partial<ShopOrder> = {}): Omit<ShopOrder, "advances"> => ({
    id: `${storeId}-o1`, customerId: null, name: "Անի", phone: "091112233", dueOn: TODAY, dueTime: "15:00", note: "«Շնորհավոր»", status: "open", receiptId: null, author: "Աննա", createdAt: at(200), updatedAt: at(200), totalAmd: 12000,
    lines: [{ productId: cake.id, nameHy: "Տորթ", nameRu: "Торт", unit: "հատ", qty: 1, unitPriceAmd: 12000, discountPct: 0 }], ...more,
  });
  const advance = (receiptId: string, cashAmd: number, cardAmd: number, rseq: number, returnOf?: string) =>
    send(returnOf ? "ADVANCE_RETURNED" : "ADVANCE_COMPLETED", { receiptId: `${storeId}-${receiptId}`, ...(returnOf ? { originalReceiptId: `${storeId}-${returnOf}` } : {}), shiftId, orderId: `${storeId}-o1`, totalAmd: cashAmd + cardAmd, cashAmd, cardAmd, fiscal: { crn: "31000000", rseq, fiscal: `F${rseq}` }, createdAt: at(100) });
  const give = (prepaidAmd: number) =>
    send("SALE_COMPLETED", { receiptId: `${storeId}-sale`, shiftId, orderId: `${storeId}-o1`, prepaidAmd, totalAmd: 12000, cashAmd: 12000 - prepaidAmd, cardAmd: 0, createdAt: at(50), fiscal: { crn: "31000000", rseq: 90, fiscal: "F90" },
      items: [{ rpid: 0, productId: cake.id, productName: "Տորթ", adgCode: "1905", dep: 1, unit: "հատ", qty: 1, unitPriceAmd: 12000, discountAmd: 0, lineTotalAmd: 12000 }] });
  const back = (prepaidAmd: number) =>
    send("RETURN_COMPLETED", { receiptId: `${storeId}-back`, originalReceiptId: `${storeId}-sale`, shiftId, orderId: `${storeId}-o1`, prepaidAmd, refundAmount: 12000, split: { cashAmountForReturn: 12000 - prepaidAmd, cardAmountForReturn: 0 }, createdAt: at(40), fiscal: { crn: "31000000", rseq: 91, fiscal: "F91" }, items: [{ rpid: 0, quantity: 1, productId: cake.id, lineRefundAmd: 12000 }] });
  const headers = async (role: "owner" | "manager" | "cashier" | "warehouse", branchId: string | null = null) => {
    const person = role === "owner" ? reg.user : await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-c${n}-${Math.random()}@shop.am`, password: "secret1", role });
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: person.id, organizationId: reg.organizationId, storeId, role, name: role, branchId, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  const first = async () => (await listOrders(storeId, null))[0]!;
  const cabinet = (more: object = {}) => saveOrder(storeId, { name: "Կարեն", phone: "", dueOn: addDays(TODAY, 1), dueTime: "", note: "", lines: [{ productId: cake.id, qty: 2 }], author: "Owner", ...more });
  const pulled = async (known = "", branchId?: string) => (await pullCatalog(storeId, undefined, { ordersVersion: known, branchId })).orders;
  return { ...reg, storeName, main, cake, send, order, advance, give, back, headers, first, cabinet, pulled, shiftId };
}
const post = (headers: HeadersInit, body: object) => POST(new Request("http://x/api/orders", { method: "POST", headers, body: JSON.stringify(body) }));

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync();
});

describe("orders with an advance", () => {
  it("keeps the advance out of the sales until the cake is given out, but in the drawer at once", async () => {
    const s = await shop();
    await s.send("ORDER_SAVED", { order: s.order() });
    await s.advance("a1", 5000, 0, 88);
    await s.advance("a1", 5000, 0, 88);
    expect(await s.first()).toMatchObject({ status: "open", paidAmd: 5000, totalAmd: 12000, branchId: s.main.id });
    const day = { from: TODAY, to: TODAY };
    expect((await salesReport(s.storeId, day)).totals).toMatchObject({ receipts: 0, netAmd: 0, cashAmd: 0, prepaidAmd: 0, advancesAmd: 5000 });
    expect((await listShifts(s.storeId))[0]).toMatchObject({ salesCount: 0, salesAmd: 0, cashAmd: 5000, advancesAmd: 5000, expectedCashAmd: 6000 });
    await s.give(5000);
    expect(await s.first()).toMatchObject({ status: "done", receiptId: `${s.storeId}-sale` });
    expect((await salesReport(s.storeId, day)).totals).toMatchObject({ receipts: 1, netAmd: 12000, cashAmd: 7000, prepaidAmd: 5000, advancesAmd: 5000 });
    expect((await listReceipts(s.storeId)).map((r) => [r.totalAmd, r.cashAmd, r.prepaidAmd])).toEqual([[12000, 7000, 5000]]);
    expect((await listShifts(s.storeId))[0]).toMatchObject({ salesAmd: 12000, cashAmd: 12000, expectedCashAmd: 13000 });
    await s.send("SHIFT_CLOSED", { shiftId: s.shiftId, closingCashAmd: 13000, closedAt: at(1) });
    expect((await listShifts(s.storeId))[0]).toMatchObject({ expectedCashAmd: 13000, closingCashAmd: 13000 });
  });

  it("opens the order again after the return of the sale and forgets an advance that was given back", async () => {
    const s = await shop();
    await s.send("ORDER_SAVED", { order: s.order() });
    await s.advance("a1", 5000, 0, 88);
    await s.give(5000);
    await s.back(5000);
    expect(await s.first()).toMatchObject({ status: "open", receiptId: null, paidAmd: 5000 });
    await expect(cancelOrder(s.storeId, `${s.storeId}-o1`, null)).rejects.toThrow("order_has_advance");
    await s.advance("r1", 5000, 0, 92, "a1");
    expect(await s.first()).toMatchObject({ paidAmd: 0, returnedAmd: 5000, advances: [] });
    expect((await salesReport(s.storeId, { from: TODAY, to: TODAY })).totals).toMatchObject({ netAmd: 0, cashAmd: 0, prepaidAmd: 0, advancesAmd: 0 });
    expect((await listShifts(s.storeId))[0]).toMatchObject({ expectedCashAmd: 1000, advancesAmd: 0 });
    await cancelOrder(s.storeId, `${s.storeId}-o1`, null);
    expect((await s.first()).status).toBe("canceled");
  });

  it("keeps the later of two edits and never lets an edit undo a closed order or a taken advance", async () => {
    const s = await shop();
    await s.send("ORDER_SAVED", { order: s.order({ updatedAt: at(90), note: "касса" }) });
    await s.send("ORDER_SAVED", { order: s.order({ updatedAt: at(150), note: "старая правка" }) });
    expect((await s.first()).note).toBe("касса");
    await saveOrder(s.storeId, { ...s.order(), note: "кабинет", author: "Owner" });
    await s.send("ORDER_SAVED", { order: s.order({ updatedAt: at(80), note: "касса без связи" }) });
    expect((await s.first()).note).toBe("кабинет");
    // отменили в кабинете, а касса без связи уже взяла деньги
    await cancelOrder(s.storeId, `${s.storeId}-o1`, null);
    await s.advance("a1", 0, 5000, 88);
    expect(await s.first()).toMatchObject({ status: "open", paidAmd: 5000 });
    await expect(saveOrder(s.storeId, { ...s.order(), lines: [], author: "x" })).rejects.toThrow("order_lines");
    await s.give(5000);
    await s.send("ORDER_SAVED", { order: s.order({ updatedAt: at(0), status: "canceled" }) });
    expect((await s.first()).status).toBe("done");
    await expect(saveOrder(s.storeId, { ...s.order(), author: "x" })).rejects.toThrow("order_closed");
  });

  it("takes the price from the card, keeps the agreed one and refuses what cannot be ordered", async () => {
    const s = await shop();
    const id = await s.cabinet();
    expect(await s.first()).toMatchObject({ id, totalAmd: 24000, author: "Owner", lines: [{ nameRu: "Торт", unitPriceAmd: 12000, qty: 2 }] });
    await upsertProduct(s.storeId, { id: s.cake.id, sku: "CAKE", nameHy: "Տորթ", nameRu: "Торт", adgCode: "1905", unit: "հատ", salePriceAmd: 15000, barcodes: [] } as never);
    await s.cabinet({ id, lines: [{ productId: s.cake.id, qty: 3 }] });
    expect((await s.first()).totalAmd).toBe(36000);
    const flour = await upsertProduct(s.storeId, { sku: "FLOUR", nameHy: "Ալյուր", nameRu: "Мука", adgCode: "1101", unit: "կգ", salePriceAmd: 0, isMaterial: true, barcodes: [] } as never);
    for (const [wrong, code] of [[{ name: " " }, "order_name"], [{ dueOn: "2027-13-45" }, "order_day"], [{ lines: [{ productId: "alien", qty: 1 }] }, "order_lines"], [{ lines: [{ productId: flour.id, qty: 1 }] }, "order_lines"], [{ lines: [{ productId: s.cake.id, qty: -1 }] }, "order_lines"], [{ id: "alien" }, "not_found"]] as const) await expect(s.cabinet(wrong), code).rejects.toThrow(code);
  });

  it("gives a till the orders of its own branch, and only when something has changed", async () => {
    const s = await shop();
    const { branch: second } = await createBranch(s.storeId, { name: "Երկրորդ", address: "Գյումրի" });
    await s.send("ORDER_SAVED", { order: s.order() });
    await s.cabinet({ branchId: second.id });
    const mine = (await s.pulled("", s.main.id))!;
    expect([mine.enabled, mine.list.map((o) => o.name)]).toEqual([true, ["Անի"]]);
    expect((await s.pulled("", second.id))!.list.map((o) => o.name)).toEqual(["Կարեն"]);
    expect(await s.pulled(mine.version, s.main.id)).toBeNull();
    await s.advance("a1", 5000, 0, 88);
    const next = (await s.pulled(mine.version, s.main.id))!;
    expect(orderPaid(next.list[0]!)).toBe(5000);
    expect(next.list[0]!.advances[0]).toMatchObject({ crn: "31000000", rseq: 88, cashAmd: 5000 });
    expect(next.list[0]).not.toHaveProperty("storeId");
    expect((await pullCatalog(s.storeId)).orders).toBeNull();
  });

  it("shows the section where it is needed: by the kind of shop, by the switch or after the first order", async () => {
    const grocery = await shop(["grocery"]);
    expect((await grocery.pulled())!).toMatchObject({ enabled: false, list: [] });
    const owner = await grocery.headers("owner");
    expect(await (await me(new Request("http://x", { headers: owner }))).json()).toMatchObject({ takesOrders: false });
    await updateSettings(grocery.storeId, { takesOrders: true });
    expect([(await getSettingsBundle(grocery.storeId)).takesOrders, (await grocery.pulled())!.enabled]).toEqual([true, true]);
    const bakery = await shop();
    expect((await getSettingsBundle(bakery.storeId)).takesOrders).toBe(true);
    await bakery.cabinet();
    await updateSettings(bakery.storeId, { takesOrders: false });
    expect((await bakery.pulled())!).toMatchObject({ enabled: false, list: [] });
  });

  it("tells the baker what is ordered for the day", async () => {
    const s = await shop();
    const egg = await upsertProduct(s.storeId, { sku: "EGG", nameHy: "Ձու", nameRu: "Яйцо", adgCode: "0407", unit: "հատ", salePriceAmd: 0, isMaterial: true, barcodes: [] } as never);
    await saveRecipe(s.storeId, { productId: s.cake.id, yieldQty: 1, shelfDays: null, lines: [{ productId: egg.id, qty: 5 }] });
    await s.cabinet();
    await s.cabinet({ lines: [{ productId: s.cake.id, qty: 1 }] });
    await cancelOrder(s.storeId, await s.cabinet(), null);
    expect([(await listRecipes(s.storeId, null, TODAY))[0]!.orderedQty, (await listRecipes(s.storeId, null, addDays(TODAY, 1)))[0]!.orderedQty]).toEqual([0, 3]);
  });

  it("asks for the right role, stays inside the branch and the shop, and goes away with the shop", async () => {
    const s = await shop();
    const { branch: second } = await createBranch(s.storeId, { name: "Երկրորդ", address: "Գյումրի" });
    const body = { action: "save", name: "Կարեն", dueOn: TODAY, lines: [{ productId: s.cake.id, qty: 1 }] };
    const cashier = await s.headers("cashier");
    expect([(await post(cashier, body)).status, (await GET(new Request("http://x/api/orders", { headers: cashier }))).status]).toEqual([403, 403]);
    const here = await s.headers("warehouse", s.main.id);
    const { id } = (await (await post(here, { ...body, branchId: second.id })).json()) as { id: string };
    expect((await s.first()).branchId).toBe(s.main.id);
    expect((await post(await s.headers("warehouse", second.id), { action: "cancel", id })).status).toBe(404);
    expect((await post(await s.headers("warehouse", second.id), { ...body, id })).status).toBe(404);
    const alien = await (await shop()).headers("owner");
    expect((await post(alien, { action: "cancel", id })).status).toBe(404);
    expect((await post(alien, { ...body, id })).status).toBe(404);
    expect((await post(here, { action: "pay" })).status).toBe(400);
    await s.send("ORDER_SAVED", { order: s.order() });
    await s.advance("a1", 5000, 0, 88);
    await adminDeleteStore(s.storeId, s.storeName);
    expect(await listOrders(s.storeId, null)).toEqual([]);
  });
});

describe("goods on credit", () => {
  it("adds up the debt from sales, returns and payments, and keeps the drawer honest", async () => {
    const s = await shop(["grocery"]);
    const buyer = await saveCustomer(s.storeId, { name: "Խանութ", phone: "093 111222", pct: 0, creditLimitAmd: 50000 });
    expect((await tillDiscounts(s.storeId))!.customers).toMatchObject([{ id: buyer.id, creditLimitAmd: 50000 }]);
    const sale = (id: string, qty: number, cashAmd: number, minutesAgo: number) =>
      s.send("SALE_COMPLETED", { receiptId: `${s.storeId}-${id}`, shiftId: s.shiftId, customerId: buyer.id, creditAmd: qty * 12000 - cashAmd, totalAmd: qty * 12000, cashAmd, cardAmd: 0, createdAt: at(minutesAgo), fiscal: { crn: "31000000", rseq: 200 + qty, fiscal: "F" },
        items: [{ rpid: 0, productId: s.cake.id, productName: "Տորթ", adgCode: "1905", dep: 1, unit: "հատ", qty, unitPriceAmd: 12000, discountAmd: 0, lineTotalAmd: qty * 12000 }] });
    await sale("c1", 2, 4000, 90);
    await s.send("RETURN_COMPLETED", { receiptId: `${s.storeId}-cb`, originalReceiptId: `${s.storeId}-c1`, shiftId: s.shiftId, creditAmd: 12000, refundAmount: 12000, split: { cashAmountForReturn: 0, cardAmountForReturn: 0 }, createdAt: at(80), fiscal: { crn: "31000000", rseq: 210, fiscal: "F" }, items: [{ rpid: 0, quantity: 1, productId: s.cake.id, lineRefundAmd: 12000 }] });
    const money = (id: string, cashAmd: number, minutesAgo: number, returnOf?: string) => s.send(returnOf ? "ADVANCE_RETURNED" : "ADVANCE_COMPLETED", { receiptId: `${s.storeId}-${id}`, ...(returnOf ? { originalReceiptId: `${s.storeId}-${returnOf}` } : {}), shiftId: s.shiftId, orderId: null, customerId: buyer.id, totalAmd: cashAmd, cashAmd, cardAmd: 0, fiscal: { crn: "31000000", rseq: 211 + minutesAgo, fiscal: "F" }, createdAt: at(minutesAgo) });
    await money("p1", 5000, 70);
    await money("p2", 1000, 60);
    await money("r2", 1000, 50, "p2");
    expect(await customerDebts(s.storeId)).toEqual({ [buyer.id]: 3000 });
    expect((await s.pulled())!).toMatchObject({ enabled: false, debts: { [buyer.id]: 3000 } });
    expect((await debtHistory(s.storeId, buyer.id)).map((r) => [r.kind, r.amountAmd, r.leftAmd])).toEqual([["paymentReturn", 1000, 3000], ["payment", -1000, 2000], ["payment", -5000, 3000], ["return", -12000, 8000], ["sale", 20000, 20000]]);
    expect((await discountsPage(s.storeId)).customers).toMatchObject([{ debtAmd: 3000, creditLimitAmd: 50000, totalAmd: 12000 }]);
    expect((await salesReport(s.storeId, { from: TODAY, to: TODAY })).totals).toMatchObject({ netAmd: 12000, cashAmd: 4000, creditAmd: 8000, debtPaidAmd: 5000, advancesAmd: 0, prepaidAmd: 0 });
    expect((await listShifts(s.storeId))[0]).toMatchObject({ salesAmd: 24000, cashAmd: 9000, expectedCashAmd: 10000 });
    await expect(deleteCustomer(s.storeId, buyer.id)).rejects.toThrow("card_debt");
    await money("p3", 3000, 40);
    expect(await customerDebts(s.storeId)).toEqual({});
    await deleteCustomer(s.storeId, buyer.id);
  });

  it("is off until the owner names a limit, and shows the history only to those who manage cards of this shop", async () => {
    const s = await shop();
    const guest = await saveCustomer(s.storeId, { name: "Անի", phone: "093 222333", pct: 5 });
    expect(guest).not.toHaveProperty("creditLimitAmd");
    for (const wrong of [-1, 1.5, Number.NaN, 1e12]) await expect(saveCustomer(s.storeId, { id: guest.id, name: "Անի", phone: "093 222333", pct: 5, creditLimitAmd: wrong })).rejects.toThrow("invalid_limit");
    await saveCustomer(s.storeId, { id: guest.id, name: "Անի", phone: "093 222333", pct: 5, creditLimitAmd: 1000 });
    expect(await saveCustomer(s.storeId, { id: guest.id, name: "Անի Ա", phone: "093 222333", pct: 5 })).toMatchObject({ creditLimitAmd: 1000 });
    const ask = async (headers: HeadersInit) => discounts(new Request(`http://x/api/discounts?debtor=${guest.id}`, { headers }));
    expect([(await ask(await s.headers("cashier"))).status, (await ask(await s.headers("manager"))).status]).toEqual([403, 200]);
    expect(await (await ask(await (await shop()).headers("owner"))).json()).toEqual({ rows: [] });
  });
});
