import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/discounts/route";
import { GET as posGet, POST as pos } from "../../app/api/pos/route";
import { addStaff, ingestSyncEvents, listStoreBranches, pullCatalog, registerStore, upsertProduct } from "../domain";
import { deleteCustomer, deleteRule, discountedLines, discountsPage, discountsVersion, saveCustomer, saveDiscountSettings, saveRule, tillDiscounts } from "../discounts";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readJournal } from "../journal";
import { addDays, dayOf } from "../period";
import { resetBridgeForTests, waitForJob } from "../print-bridge";
import { signSession } from "../session";

const TODAY = dayOf(Date.now());
const YESTERDAY = addDays(TODAY, -1);
const all = { name: "Բոլորին", pct: 10, target: "all" as const, targetIds: [], minQty: 1 };

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Disc ${n}`, ownerName: "Աննա", phone: `0778${String(n).padStart(5, "0")}`, email: `disc${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 500, brand: "Аштарак" } as never);
  const camel = await upsertProduct(storeId, { sku: "CAMEL", nameHy: "Camel", nameRu: "Camel", adgCode: "2402", unit: "հատ", salePriceAmd: 900 } as never);
  await pullCatalog(storeId);
  const as = async (role: "owner" | "manager" | "cashier" | "warehouse" | "accountant") => {
    const person = role === "owner" ? reg.user : await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-d${n}-${Math.random()}@shop.am`, password: "secret1", role });
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: person.id, organizationId: reg.organizationId, storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  const branch = (await listStoreBranches(storeId))[0]!;
  return { ...reg, milk, camel, as, ev, branch };
}
const names = async (storeId: string) => (await tillDiscounts(storeId))!.rules.map((r) => r.name);

describe("discount rules and customer cards of a shop", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync();
    resetBridgeForTests();
  });
  afterEach(() => resetBridgeForTests());

  it("keeps only sensible rules and gives the till those that can still work", async () => {
    const { storeId, milk } = await shop();
    await saveRule(storeId, all);
    await saveRule(storeId, { ...all, name: "Կաթ", target: "products", targetIds: [milk.id, "alien"] });
    await saveRule(storeId, { ...all, name: "Անցած", to: YESTERDAY });
    await saveRule(storeId, { ...all, name: "Անջատված", isActive: false });
    expect((await names(storeId)).sort()).toEqual(["Բոլորին", "Կաթ"]);
    expect((await discountsPage(storeId)).rules.find((r) => r.name === "Կաթ")!.targetIds).toEqual([milk.id]);
    for (const wrong of [{ pct: 0 }, { pct: 100 }, { pct: "5" }, { name: " " }, { target: "group", targetIds: ["tobacco"] }, { target: "brand", targetIds: [] }, { from: TODAY, to: YESTERDAY }, { timeFrom: "25:00" }, { timeFrom: "10:00", timeTo: "10:00" }, { minQty: 0 }, { from: "2027-02-30" }]) {
      await expect(saveRule(storeId, { ...all, ...wrong } as never), JSON.stringify(wrong)).rejects.toThrow();
    }
  });

  it("tells the till when something changed and nothing when it did not", async () => {
    const { storeId } = await shop();
    const first = (await tillDiscounts(storeId))!;
    expect(await tillDiscounts(storeId, first.version)).toBeNull();
    expect((await pullCatalog(storeId, undefined, { discountsVersion: first.version })).discounts).toBeNull();
    // старая касса о скидках не спрашивает
    expect((await pullCatalog(storeId)).discounts).toBeNull();
    const versions = new Set([first.version]);
    const changed = async () => {
      const version = await discountsVersion(storeId);
      expect(versions.has(version)).toBe(false);
      versions.add(version);
      await new Promise((next) => setTimeout(next, 3));
    };
    await saveRule(storeId, all);
    await changed();
    const [rule] = (await tillDiscounts(storeId))!.rules;
    await saveRule(storeId, { ...rule!, pct: 12 });
    await changed();
    const card = await saveCustomer(storeId, { name: "Анна", phone: "077 123456", pct: 5 });
    await changed();
    await saveDiscountSettings(storeId, { cashierMax: 5 });
    await changed();
    await deleteRule(storeId, rule!.id);
    await changed();
    await deleteCustomer(storeId, card.id);
    await changed();
    const last = (await pullCatalog(storeId, undefined, { discountsVersion: "" })).discounts;
    expect(last).toMatchObject({ rules: [], customers: [], cashierMax: 5 });
  });

  it("does not give one phone or card to two people", async () => {
    const { storeId } = await shop();
    const anna = await saveCustomer(storeId, { name: "Анна", phone: "+374 77 123456", code: "C-1", pct: 5 });
    await expect(saveCustomer(storeId, { name: "Карен", phone: "077123456", pct: 5 })).rejects.toThrow("card_taken");
    await expect(saveCustomer(storeId, { name: "Карен", code: "c-1", pct: 5 })).rejects.toThrow("card_taken");
    await expect(saveCustomer(storeId, { name: "Карен", pct: 5 })).rejects.toThrow("invalid_card");
    await saveCustomer(storeId, { ...anna, pct: 7 });
    await deleteCustomer(storeId, anna.id);
    await saveCustomer(storeId, { name: "Карен", phone: "077123456", code: "C-1", pct: 3 });
    expect((await discountsPage(storeId)).customers.map((c) => [c.name, c.pct])).toEqual([["Карен", 3]]);
  });

  it("never gives a customer the code of a product", async () => {
    const { storeId } = await shop();
    await upsertProduct(storeId, { sku: "GATA", nameHy: "Գաթա", nameRu: "Гата", adgCode: "1905", unit: "հատ", salePriceAmd: 600, tillCode: "302", barcodes: ["4850001000016"] } as never);
    for (const code of ["302", "0302", "4850001000016"]) await expect(saveCustomer(storeId, { name: "Карен", code, pct: 5 }), code).rejects.toThrow("code_taken");
    expect(await saveCustomer(storeId, { name: "Карен", code: "550000", pct: 5 })).toMatchObject({ code: "550000", pct: 5 });
    expect(await saveCustomer(storeId, { name: "Анна", code: "303", pct: 5 })).toMatchObject({ code: "303" });
  });

  it("does not let a cashier of a new shop take anything off", async () => {
    const s = await shop();
    expect((await tillDiscounts(s.storeId))!.cashierMax).toBe(0);
    const typed = { productId: s.milk.id, qty: 1, discountPct: 1, discountBy: "manual" };
    await expect(discountedLines(s.storeId, "cashier", [typed] as never, null)).rejects.toThrow("DISCOUNT_LIMIT");
    expect((await discountedLines(s.storeId, "owner", [typed] as never, null)).lines[0]).toMatchObject({ discountPct: 1 });
  });

  it("counts the sale on the server: rule, card and the cashier's limit", async () => {
    const s = await shop();
    await saveRule(s.storeId, all);
    await saveDiscountSettings(s.storeId, { cashierMax: 5, newCardPct: 3 });
    const card = await saveCustomer(s.storeId, { name: "Анна", phone: "077123456", pct: 15 });
    const cashier = await s.as("cashier");
    const owner = await s.as("owner");
    const sell = async (headers: Record<string, string>, body: object) => {
      const job = waitForJob({ storeId: s.storeId, branchId: s.branch.id, terminalId: "till-9", name: "Till", shiftOpen: true, hdmConfigured: true, version: "1" }, 300);
      const res = await pos(new Request("http://t/api/pos", { method: "POST", headers, body: JSON.stringify({ action: "sale", terminalId: "till-9", branchId: s.branch.id, paymentMethod: "cash", idempotencyKey: crypto.randomUUID(), ...body }) }));
      return { status: res.status, answer: (await res.json()) as { error?: string }, payload: (await job)?.payload as { lines: Array<{ discountPct: number; discountBy?: string }>; expectedTotalAmd: number; customerId: string | null } | undefined };
    };
    const line = { productId: s.milk.id, qty: 2, discountPct: 0 };
    const [rule] = (await tillDiscounts(s.storeId))!.rules;
    expect((await sell(owner, { lines: [line], totalAmd: 900 })).payload).toMatchObject({ lines: [{ discountPct: 10, discountBy: `rule:${rule!.id}` }], expectedTotalAmd: 900, customerId: null });
    // на товар по акции карта не действует, хотя по ней вышло бы дешевле; покупку ей всё равно засчитывают
    expect((await sell(owner, { lines: [line], customerId: card.id })).payload).toMatchObject({ lines: [{ discountPct: 10, discountBy: `rule:${rule!.id}` }], expectedTotalAmd: 900, customerId: card.id });
    await saveRule(s.storeId, { ...all, id: rule!.id, isActive: false });
    expect((await sell(owner, { lines: [line], customerId: card.id })).payload).toMatchObject({ lines: [{ discountPct: 15, discountBy: "card" }], expectedTotalAmd: 850, customerId: card.id });
    await saveRule(s.storeId, { ...all, id: rule!.id });
    // браузер показал старую сумму или прислал свою «скидку по правилу»
    expect(await sell(owner, { lines: [line], totalAmd: 1000 })).toMatchObject({ status: 409, answer: { error: "TOTAL_CHANGED" } });
    expect((await sell(owner, { lines: [{ ...line, discountPct: 90, discountBy: `rule:${rule!.id}` }] })).payload!.expectedTotalAmd).toBe(900);
    const typed = { ...line, discountPct: 20, discountBy: "manual" };
    expect(await sell(cashier, { lines: [typed] })).toMatchObject({ status: 400, answer: { error: "DISCOUNT_LIMIT" } });
    expect(await sell(cashier, { lines: [{ ...typed, discountBy: undefined }] })).toMatchObject({ answer: { error: "DISCOUNT_LIMIT" } });
    expect((await sell(owner, { lines: [typed] })).payload).toMatchObject({ lines: [{ discountPct: 20, discountBy: "manual" }], expectedTotalAmd: 800 });
    // на табак скидки нет ни по правилу, ни по карте, ни руками
    expect((await sell(owner, { lines: [{ ...typed, productId: s.camel.id, qty: 1 }], customerId: card.id })).payload).toMatchObject({ lines: [{ discountPct: 0 }], expectedTotalAmd: 900 });
    const shown = (await (await posGet(new Request("http://t/api/pos", { headers: cashier }))).json()) as { discounts: { cashierMax: number }; role: string };
    expect([shown.discounts.cashierMax, shown.role]).toEqual([5, "cashier"]);
  });

  it("sells at the wholesale price only when the server agrees, and keeps the till informed", async () => {
    const s = await shop();
    const owner = await s.as("owner");
    const before = (await tillDiscounts(s.storeId))!.version;
    const put = (id: string, adgCode: string, more: object) => upsertProduct(s.storeId, { id, sku: id.slice(0, 8), nameHy: "x", nameRu: "x", adgCode, unit: "հատ", ...more } as never);
    await put(s.milk.id, "0401", { wholesalePriceAmd: 400, wholesaleFromQty: 10 });
    const known = (await tillDiscounts(s.storeId, before))!;
    expect(known.wholesale).toEqual({ [s.milk.id]: [400, 10] });
    expect(await tillDiscounts(s.storeId, known.version)).toBeNull();
    await put(s.milk.id, "0401", { wholesaleFromQty: 12 });
    expect((await tillDiscounts(s.storeId, known.version))!.wholesale).toEqual({ [s.milk.id]: [400, 12] });
    // карточку сохранили с кассы или из старой программы: опт не теряется; на табак его нет
    await put(s.milk.id, "0401", { salePriceAmd: 500 });
    expect(await put(s.camel.id, "2402", { wholesalePriceAmd: 800 })).toMatchObject({ wholesalePriceAmd: null });
    for (const wrong of [{ wholesalePriceAmd: -5 }, { wholesaleFromQty: -1 }]) await expect(put(s.milk.id, "0401", wrong)).rejects.toThrow("invalid_price");

    const buyer = await saveCustomer(s.storeId, { name: "Մեծածախ", phone: "077555555", pct: 0, wholesale: true });
    expect((await tillDiscounts(s.storeId))!.customers).toEqual([{ id: buyer.id, name: "Մեծածախ", phone: "077555555", code: "", pct: 0, wholesale: true }]);
    const sell = async (body: object) => {
      const job = waitForJob({ storeId: s.storeId, branchId: s.branch.id, terminalId: "till-9", name: "Till", shiftOpen: true, hdmConfigured: true, version: "1" }, 300);
      const res = await pos(new Request("http://t/api/pos", { method: "POST", headers: owner, body: JSON.stringify({ action: "sale", terminalId: "till-9", branchId: s.branch.id, paymentMethod: "cash", idempotencyKey: crypto.randomUUID(), ...body }) }));
      expect(res.status).toBe(200);
      const payload = (await job)!.payload as { lines: Array<{ unitPriceAmd: number; discountPct: number }>; expectedTotalAmd: number };
      return [payload.lines[0]!.unitPriceAmd, payload.expectedTotalAmd];
    };
    const line = { productId: s.milk.id, discountPct: 0 };
    expect(await sell({ lines: [{ ...line, qty: 12 }] })).toEqual([400, 4800]);
    expect(await sell({ lines: [{ ...line, qty: 2 }] })).toEqual([500, 1000]);
    expect(await sell({ lines: [{ ...line, qty: 2 }], customerId: buyer.id })).toEqual([400, 800]);
    // браузер прислал свою «оптовую цену»
    expect(await sell({ lines: [{ ...line, qty: 2, wholesaleAmd: 1 }] })).toEqual([500, 1000]);
    const { rows } = await readJournal(s.storeId, { from: TODAY, to: TODAY });
    expect(rows.find((r) => r.changes.some((c) => c.field === "wholesalePriceAmd" && c.to === 400))).toMatchObject({ kind: "price" });
  });

  it("lets a cashier issue a card only with the percent the owner allowed", async () => {
    const s = await shop();
    const cashier = await s.as("cashier");
    const issue = async (body: object) => pos(new Request("http://t/api/pos", { method: "POST", headers: cashier, body: JSON.stringify({ action: "card", ...body }) }));
    expect((await issue({ name: "Анна", phone: "077123456" })).status).toBe(403);
    await saveDiscountSettings(s.storeId, { newCardPct: 4 });
    expect(await (await issue({ name: "Анна", phone: "077123456", pct: 90 })).json()).toMatchObject({ card: { name: "Анна", pct: 4 } });
    // касса без интернета выдала такую же и ещё одну
    await ingestSyncEvents(s.storeId, [s.ev("c1", "CUSTOMER_SAVED", { id: "local-1", name: "Анна 2", phone: "+37477123456" }), s.ev("c2", "CUSTOMER_SAVED", { id: "local-2", name: "Карен", code: "K-9", pct: 90, by: { id: s.user.id, name: "x" } })]);
    expect((await discountsPage(s.storeId)).customers.map((c) => [c.name, c.pct])).toEqual([["Анна", 4], ["Карен", 4]]);
    const rows = (await readJournal(s.storeId, { from: TODAY, to: TODAY })).rows.filter((r) => r.kind === "card_new");
    expect(rows.map((r) => [r.title, r.who]).sort()).toEqual([["Анна", "cashier"], ["Карен", "Աննա"]]);
  });

  it("counts what the discounts cost and what each customer bought", async () => {
    const s = await shop();
    await saveRule(s.storeId, all);
    const [rule] = (await tillDiscounts(s.storeId))!.rules;
    const card = await saveCustomer(s.storeId, { name: "Анна", phone: "077123456", pct: 15 });
    const sale = (key: string, by: string | undefined, customerId: string | null, discountAmd: number) =>
      s.ev(key, "SALE_COMPLETED", {
        receiptId: `${s.storeId}-${key}`, shiftId: `${s.storeId}-sh`, totalAmd: 500 - discountAmd, cashAmd: 500 - discountAmd, cardAmd: 0, createdAt: new Date().toISOString(), fiscal: { rseq: Number(key.slice(1)), crn: "1", fiscal: "F" }, customerId,
        items: [{ rpid: 0, productId: s.milk.id, productName: "Կաթ", adgCode: "0401", dep: 1, unit: "հատ", qty: 1, unitPriceAmd: 500, discountAmd, discountBy: by, lineTotalAmd: 500 - discountAmd }],
      });
    await ingestSyncEvents(s.storeId, [
      s.ev("o", "SHIFT_OPENED", { shiftId: `${s.storeId}-sh`, cashierId: s.user.id, openingCashAmd: 0, openedAt: new Date(Date.now() - 1000).toISOString() }),
      sale("s1", `rule:${rule!.id}`, null, 50), sale("s2", "card", card.id, 75), sale("s3", "manual", null, 20), sale("s4", undefined, null, 10), sale("s5", undefined, card.id, 0),
      s.ev("r1", "RETURN_COMPLETED", { receiptId: `${s.storeId}-r1`, originalReceiptId: `${s.storeId}-s5`, shiftId: `${s.storeId}-sh`, refundAmount: 500, split: { cashAmountForReturn: 500 }, createdAt: new Date().toISOString(), fiscal: { rseq: 90, crn: "1", fiscal: "F" }, items: [{ rpid: 0, productId: s.milk.id, quantity: 1, lineRefundAmd: 500 }] }),
    ]);
    const page = await discountsPage(s.storeId);
    expect(page.rules[0]).toMatchObject({ receipts: 1, discountAmd: 50 });
    expect(page.other).toEqual({ manual: { receipts: 2, discountAmd: 30 }, card: { receipts: 1, discountAmd: 75 } });
    expect(page.customers[0]).toMatchObject({ receipts: 2, totalAmd: 425 });
    // в журнале только то, что уступил человек
    expect((await readJournal(s.storeId, { from: TODAY, to: TODAY })).rows.filter((r) => r.kind === "discount").map((r) => r.amountAmd).sort()).toEqual([10, 20]);
  });

  it("is open to the owner and the manager only", async () => {
    const s = await shop();
    for (const role of ["cashier", "warehouse", "accountant"] as const) {
      const headers = await s.as(role);
      expect((await GET(new Request("http://t/api/discounts", { headers }))).status, role).toBe(403);
      expect((await POST(new Request("http://t/api/discounts", { method: "POST", headers, body: JSON.stringify({ action: "rule", rule: all }) }))).status, role).toBe(403);
    }
    const headers = await s.as("manager");
    const post = async (body: object) => POST(new Request("http://t/api/discounts", { method: "POST", headers, body: JSON.stringify(body) }));
    expect(await (await post({ action: "rule", rule: all })).json()).toMatchObject({ rules: [{ name: "Բոլորին", pct: 10 }] });
    expect((await post({ action: "rule", rule: { ...all, pct: 500 } })).status).toBe(400);
    expect((await post({ action: "nothing" })).status).toBe(400);
    expect((await readJournal(s.storeId, { from: TODAY, to: TODAY })).rows.find((r) => r.kind === "rule_new")).toMatchObject({ who: "manager", title: "Բոլորին", changes: [{ field: "pct", from: null, to: 10 }] });
  });
});
