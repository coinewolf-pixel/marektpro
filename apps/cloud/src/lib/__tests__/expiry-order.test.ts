import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as expiryGet, POST as expiryPost } from "../../app/api/stock/expiry/route";
import { GET as orderGet } from "../../app/api/stock/order/route";
import { addStaff, applyStockBatch, cancelDelivery, createBranch, ingestSyncEvents, listDeliveries, listProducts, listStoreBranches, registerStore, upsertProduct } from "../domain";
import { listExpiring } from "../expiry";
import { adminUpdateStore } from "../admin";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readJournal } from "../journal";
import { orderList } from "../order-list";
import { addDays, dayOf } from "../period";
import { signSession } from "../session";

const TODAY = dayOf(Date.now());
const IN = (days: number) => addDays(TODAY, days);

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Exp ${n}`, ownerName: "Աննա", phone: `0779${String(n).padStart(5, "0")}`, email: `exp${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  const card = (sku: string, more: object = {}) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: `${sku} ru`, adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, ...more } as never);
  const milk = await card("MILK");
  const bread = await card("BREAD", { minStockQty: 10 });
  const as = async (role: "owner" | "manager" | "cashier" | "warehouse", branchId: string | null = null) => {
    const person = role === "owner" ? reg.user : await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-e${n}-${Math.random()}@shop.am`, password: "secret1", role });
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: person.id, organizationId: reg.organizationId, storeId, role, name: role, branchId, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  const receive = (lines: Array<{ productId: string; qty: number; expiresOn?: string | null }>, supplier = "", batchId?: string, branchId?: string) =>
    applyStockBatch(storeId, { type: "receive", batchId, lines, branchId, delivery: { supplier, number: "", date: null }, author: "Աննա" });
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  const main = (await listStoreBranches(storeId))[0]!;
  return { ...reg, milk, bread, card, as, receive, ev, main };
}
const left = async (storeId: string, days = 30, branchId?: string) => (await listExpiring(storeId, days, branchId)).map((r) => [r.nameHy, r.daysLeft, r.leftQty]);
const stockOf = async (storeId: string, id: string) => (await listProducts(storeId)).find((p) => p.id === id)!.stockQty;
const post = (headers: HeadersInit, body: object) => expiryPost(new Request("http://x/api/stock/expiry", { method: "POST", headers, body: JSON.stringify(body) }));

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync();
});

describe("goods with an expiry date", () => {
  it("lists what ends soon and counts the closest date as sold first", async () => {
    const { storeId, milk, bread, receive } = await shop();
    await receive([{ productId: milk.id, qty: 10, expiresOn: IN(3) }, { productId: bread.id, qty: 5 }]);
    await receive([{ productId: milk.id, qty: 20, expiresOn: IN(25) }]);
    await receive([{ productId: milk.id, qty: 4, expiresOn: IN(80) }]);
    expect(await left(storeId)).toEqual([["MILK", 3, 10], ["MILK", 25, 20]]);
    expect(await left(storeId, 7)).toEqual([["MILK", 3, 10]]);
    await applyStockBatch(storeId, { type: "writeoff", lines: [{ productId: milk.id, qty: 12 }] });
    expect(await left(storeId, 90)).toEqual([["MILK", 25, 18], ["MILK", 80, 4]]);
  });

  it("takes the date from a till and does not lose a delivery with a wrong one", async () => {
    const { storeId, milk, bread, ev } = await shop();
    const moved = (key: string, lines: object[]) => ev(key, "STOCK_MOVED", { batchId: key, type: "receive", lines, delivery: { supplier: "Աշտարակ", number: "1", date: null }, by: { id: "u1", name: "Կարեն" } });
    const events = [moved("till-batch-1", [{ productId: milk.id, sku: "MILK", qty: 6, expiresOn: IN(5) }, { productId: bread.id, sku: "BREAD", qty: 3, expiresOn: "0027-01-10" }])];
    await ingestSyncEvents(storeId, events);
    await ingestSyncEvents(storeId, events);
    expect(await left(storeId)).toEqual([["MILK", 5, 6]]);
    expect(await stockOf(storeId, bread.id)).toBe(3);
  });

  it("writes off spoiled goods once and remembers who did it", async () => {
    const { storeId, milk, receive, as } = await shop();
    await receive([{ productId: milk.id, qty: 8, expiresOn: IN(-2) }]);
    const owner = await as("owner");
    const [row] = await listExpiring(storeId, 7);
    expect([row!.daysLeft, row!.costAmd]).toEqual([-2, 2400]);
    const body = { action: "writeoff", id: row!.id, qty: 7, locale: "ru" };
    expect((await post(owner, body)).status).toBe(200);
    expect((await post(owner, body)).status).toBe(404);
    expect(await stockOf(storeId, milk.id)).toBe(1);
    expect(await left(storeId)).toEqual([]);
    const { rows } = await readJournal(storeId, { from: TODAY, to: TODAY }, "ru");
    expect(rows.find((r) => r.kind === "writeoff")).toMatchObject({ who: "owner", qty: 7, amountAmd: 2100, note: "Истёк срок годности" });
  });

  it("adds a date for goods already on the shelf and takes a finished batch off", async () => {
    const { storeId, milk, receive, as } = await shop();
    await receive([{ productId: milk.id, qty: 5 }]);
    const keeper = await as("warehouse");
    const add = { action: "add", productId: milk.id, expiresOn: IN(10), qty: 5 };
    expect((await post(keeper, add)).status).toBe(200);
    const [row] = await listExpiring(storeId, 30);
    expect((await post(keeper, { action: "close", id: row!.id })).status).toBe(200);
    expect(await left(storeId)).toEqual([]);
    expect(await stockOf(storeId, milk.id)).toBe(5);
    for (const wrong of [{ expiresOn: "2027-02-30" }, { expiresOn: "" }, { expiresOn: IN(-900) }, { qty: 0 }, { qty: "x" }, { productId: "alien" }]) expect((await post(keeper, { ...add, ...wrong })).status, JSON.stringify(wrong)).toBeGreaterThanOrEqual(400);
    expect((await post(keeper, { action: "melt" })).status).toBe(400);
  });

  it("forgets the dates of a canceled delivery", async () => {
    const { storeId, milk, receive } = await shop();
    await receive([{ productId: milk.id, qty: 5 }]);
    await receive([{ productId: milk.id, qty: 5, expiresOn: IN(4) }], "Աշտարակ");
    const doc = (await listDeliveries(storeId, "all")).find((d) => d.supplier === "Աշտարակ")!;
    expect(doc.author).toBe("Աննա");
    await cancelDelivery(storeId, doc.id);
    expect(await left(storeId)).toEqual([]);
  });

  it("keeps branches, shops and roles apart", async () => {
    const { storeId, organizationId, milk, receive, as, main } = await shop();
    await adminUpdateStore(storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 } as never);
    const { branch } = await createBranch(storeId, { name: "Երկրորդ", address: "Երևան" } as never);
    await receive([{ productId: milk.id, qty: 3, expiresOn: IN(3) }], "", undefined, main.id);
    await receive([{ productId: milk.id, qty: 4, expiresOn: IN(3) }], "", undefined, branch.id);
    expect(await left(storeId, 7, branch.id)).toEqual([["MILK", 3, 4]]);
    expect(await left(storeId, 7)).toHaveLength(2);
    const theirs = (await listExpiring(storeId, 7, main.id))[0]!;
    const keeper = await as("warehouse", branch.id);
    expect((await post(keeper, { action: "close", id: theirs.id })).status).toBe(404);
    expect((await post(keeper, { action: "writeoff", id: theirs.id, qty: 1 })).status).toBe(404);
    const other = await shop();
    expect(other.organizationId).not.toBe(organizationId);
    expect((await post(await other.as("owner"), { action: "close", id: theirs.id })).status).toBe(404);
    const get = async (role: "cashier" | "manager" | "owner", format = "") => expiryGet(new Request(`http://x/api/stock/expiry?days=7${format}`, { headers: await as(role) }));
    expect((await get("cashier")).status).toBe(403);
    expect((await post(await as("cashier"), { action: "close", id: theirs.id })).status).toBe(403);
    expect(((await (await get("manager")).json()) as { rows: Array<{ costAmd: number | null }> }).rows.every((r) => r.costAmd === null)).toBe(true);
    const xlsx = unzipSync(new Uint8Array(await (await get("owner", "&format=xlsx&locale=ru")).arrayBuffer()));
    expect(strFromU8(xlsx["xl/worksheets/sheet1.xml"]!)).toContain("MILK ru");
  });
});

describe("what to order", () => {
  const sale = (storeId: string, productId: string, qty: number, daysAgo: number) => ({
    receiptId: `${storeId}-${productId}-${daysAgo}`, shiftId: `${storeId}-sh`, totalAmd: 500 * qty, cashAmd: 500 * qty, cardAmd: 0, createdAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(), fiscal: { rseq: 1, crn: "31000000", fiscal: "F" },
    items: [{ rpid: 0, productId, productName: "x", adgCode: "0401", dep: 1, unit: "հատ", qty, unitPriceAmd: 500, discountAmd: 0, lineTotalAmd: 500 * qty }],
  });

  it("groups by the last supplier and counts from sales, stock and the minimum", async () => {
    const { storeId, user, milk, bread, receive, card, ev, as } = await shop();
    const gum = await card("GUM");
    await receive([{ productId: milk.id, qty: 40 }], "Հին ՍՊԸ");
    await receive([{ productId: milk.id, qty: 10 }, { productId: gum.id, qty: 2 }], "Աշտարակ");
    // возврат и отменённый приход поставщика не меняют
    await receive([{ productId: milk.id, qty: 1 }], "Սխալ");
    await cancelDelivery(storeId, (await listDeliveries(storeId, "all")).find((d) => d.supplier === "Սխալ")!.id);
    await ingestSyncEvents(storeId, [
      ev("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: user.id, openingCashAmd: 0, openedAt: new Date(Date.now() - 25 * 86_400_000).toISOString() }),
      ev("s1", "SALE_COMPLETED", sale(storeId, milk.id, 20, 20)), ev("s2", "SALE_COMPLETED", sale(storeId, milk.id, 20, 2)), ev("s3", "SALE_COMPLETED", sale(storeId, gum.id, 1, 1)),
    ]);
    const groups = await orderList(storeId, 14, "all");
    // молоко: 40 за 20 дней это 2 в день, на 14 дней 28, есть 10
    expect(groups.map((g) => [g.supplier, g.rows.map((r) => [r.nameHy, r.stockQty, Math.round(r.perDay), r.qty, r.sumAmd])])).toEqual([
      ["Աշտարակ", [["MILK", 10, 2, 18, 5400]]],
      ["", [["BREAD", 0, 0, 10, 3000]]],
    ]);
    const get = async (role: "cashier" | "manager" | "owner", more = "") => orderGet(new Request(`http://x/api/stock/order?days=14${more}`, { headers: await as(role) }));
    expect((await get("cashier")).status).toBe(403);
    const seen = (await (await get("manager")).json()) as { groups: Array<{ rows: Array<{ sumAmd: number | null; costPriceAmd: number | null }> }> };
    expect(seen.groups.flatMap((g) => g.rows).every((r) => r.sumAmd === null && r.costPriceAmd === null)).toBe(true);
    const xlsx = unzipSync(new Uint8Array(await (await get("owner", "&format=xlsx&locale=ru")).arrayBuffer()));
    const sheet = strFromU8(xlsx["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("Աշտարակ");
    expect(sheet).toContain("Без поставщика");
    expect(bread.minStockQty).toBe(10);
  });
});
