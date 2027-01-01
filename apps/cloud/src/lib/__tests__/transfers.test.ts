import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { DELETE, GET as one } from "../../app/api/stock/transfer/[id]/route";
import { GET, POST } from "../../app/api/stock/transfer/route";
import { adminUpdateStore } from "../admin";
import { addStaff, applyStockBatch, createBranch, listProducts, listStoreBranches, registerStore, upsertProduct } from "../domain";
import { listExpiring } from "../expiry";
import { resetFileStoreForTestsAsync } from "../file-store";
import { ct } from "../i18n";
import { readJournal } from "../journal";
import { addDays, dayOf, quarterOf } from "../period";
import { waybillHtml } from "../print-waybill";
import { signSession } from "../session";
import { listSuppliers } from "../suppliers";
import { quarterTax } from "../tax-quarter";
import { cancelTransfer, getTransfer, listTransfers, transferGoods } from "../transfers";

const TODAY = dayOf(Date.now());
let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Move ${n}`, ownerName: "Աննա", phone: `0776${String(n).padStart(5, "0")}`, email: `move${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  await adminUpdateStore(storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 } as never);
  const main = (await listStoreBranches(storeId))[0]!;
  const { branch: second } = await createBranch(storeId, { name: "Երկրորդ", address: "Գյումրի" });
  const card = (sku: string) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: `${sku} <ru>`, adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, barcodes: [`48500${n}${sku}`] } as never);
  const [milk, bread] = [await card("MILK"), await card("BREAD")];
  const receive = (lines: Array<{ productId: string; qty: number; expiresOn?: string }>, branchId = main.id) => applyStockBatch(storeId, { type: "receive", branchId, lines });
  const as = async (role: "owner" | "manager" | "cashier" | "warehouse", branchId: string | null = null) => {
    const person = role === "owner" ? reg.user : await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-m${n}-${Math.random()}@shop.am`, password: "secret1", role });
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: person.id, organizationId: reg.organizationId, storeId, role, name: role, branchId, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  const stock = async (branchId: string) => Object.fromEntries((await listProducts(storeId, branchId)).map((p) => [p.sku, p.stockQty]));
  return { ...reg, main, second, milk, bread, receive, as, stock };
}
const post = (headers: HeadersInit, body: object) => POST(new Request("http://x/api/stock/transfer", { method: "POST", headers, body: JSON.stringify(body) }));
const at = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync();
});

describe("moving goods between own shops", () => {
  it("moves the whole list once, or nothing at all", async () => {
    const { storeId, main, second, milk, bread, receive, stock } = await shop();
    await receive([{ productId: milk.id, qty: 10 }, { productId: bread.id, qty: 2.5 }]);
    const doc = { batchId: "move-0001", fromBranchId: main.id, toBranchId: second.id, lines: [{ productId: milk.id, qty: 3 }, { productId: bread.id, qty: 1.5 }, { productId: milk.id, qty: 1 }] };
    expect((await transferGoods(storeId, doc)).number).toBe("1");
    await expect(transferGoods(storeId, doc)).rejects.toThrow("already_moved");
    expect([await stock(main.id), await stock(second.id)]).toEqual([{ MILK: 6, BREAD: 1 }, { MILK: 4, BREAD: 1.5 }]);
    await expect(transferGoods(storeId, { ...doc, batchId: undefined, lines: [{ productId: milk.id, qty: 1 }, { productId: bread.id, qty: 2 }] })).rejects.toThrow("insufficient_stock");
    for (const wrong of [{ lines: [] }, { lines: [{ productId: milk.id, qty: 0 }] }, { lines: [{ productId: milk.id, qty: -1 }] }, { lines: [{ productId: "alien", qty: 1 }] }, { toBranchId: main.id }, { toBranchId: "alien" }]) await expect(transferGoods(storeId, { ...doc, batchId: undefined, ...wrong }), JSON.stringify(wrong)).rejects.toThrow();
    expect([await stock(main.id), await stock(second.id)]).toEqual([{ MILK: 6, BREAD: 1 }, { MILK: 4, BREAD: 1.5 }]);
    const again = await transferGoods(storeId, { ...doc, batchId: undefined, lines: [{ productId: milk.id, qty: 1 }] });
    expect(again.number).toBe("2");
  });

  it("takes the expiry dates along and brings everything back when canceled", async () => {
    const { storeId, main, second, milk, receive, stock } = await shop();
    const dates = async (branchId: string) => (await listExpiring(storeId, 90, branchId)).map((r) => [r.daysLeft, r.leftQty]);
    await receive([{ productId: milk.id, qty: 2 }]);
    await receive([{ productId: milk.id, qty: 5, expiresOn: addDays(TODAY, 3) }]);
    await receive([{ productId: milk.id, qty: 5, expiresOn: addDays(TODAY, 40) }]);
    const doc = await transferGoods(storeId, { fromBranchId: main.id, toBranchId: second.id, lines: [{ productId: milk.id, qty: 9 }], note: "խանութ 2" });
    expect([await dates(main.id), await dates(second.id)]).toEqual([[[40, 3]], [[3, 5], [40, 2]]]);
    await cancelTransfer(storeId, doc.id);
    await cancelTransfer(storeId, doc.id);
    expect([await stock(main.id), await stock(second.id)]).toEqual([{ MILK: 12, BREAD: 0 }, { MILK: 0, BREAD: 0 }]);
    expect([await dates(main.id), await dates(second.id)]).toEqual([[[3, 5], [40, 5]], []]);
    const seen = await getTransfer(storeId, doc.id);
    expect(seen.lines.map((l) => l.qty)).toEqual([9]);
    expect(seen.note).toBe("խանութ 2");
    expect((await listTransfers(storeId))[0]!.canceledAt).toBeTruthy();
  });

  it("is not a purchase, a debt or a receipt, and the owner sees who moved it", async () => {
    const { storeId, main, second, milk, receive, as } = await shop();
    await receive([{ productId: milk.id, qty: 4 }]);
    const before = await quarterTax(storeId, quarterOf(TODAY));
    const res = await post(await as("warehouse"), { fromBranchId: main.id, toBranchId: second.id, lines: [{ productId: milk.id, qty: 4 }] });
    expect(res.status).toBe(200);
    expect((await quarterTax(storeId, quarterOf(TODAY))).purchases).toEqual(before.purchases);
    expect(await listSuppliers(storeId)).toEqual([]);
    const { rows } = await readJournal(storeId, { from: TODAY, to: TODAY }, "ru");
    expect(rows.find((r) => r.kind === "transfer")).toMatchObject({ who: "warehouse", title: "№ 1 → Երկրորդ", amountAmd: 1200 });
  });

  it("lets a person of one shop send only from it, and shows costs only to those who may see them", async () => {
    const { storeId, main, second, milk, receive, as } = await shop();
    await receive([{ productId: milk.id, qty: 4 }]);
    const body = { fromBranchId: main.id, toBranchId: second.id, lines: [{ productId: milk.id, qty: 1 }] };
    expect((await post(await as("cashier"), body)).status).toBe(403);
    const there = await as("warehouse", second.id);
    expect((await post(there, body)).status).toBe(403);
    const { id } = (await (await post(await as("warehouse", main.id), body)).json()) as { id: string };
    const get = (headers: HeadersInit) => one(new Request("http://x", { headers }), at(id));
    expect((await get(there)).status).toBe(200);
    expect((await DELETE(new Request("http://x", { headers: there }), at(id))).status).toBe(403);
    const { branch: third } = await createBranch(storeId, { name: "Երրորդ", address: "Վանաձոր" });
    expect((await get(await as("warehouse", third.id))).status).toBe(404);
    expect(((await (await GET(new Request(`http://x?branchId=${third.id}`, { headers: await as("owner") }))).json()) as { transfers: unknown[] }).transfers).toEqual([]);
    const seen = (await (await get(await as("manager"))).json()) as { transfer: { totalAmd: null }; lines: Array<{ costPriceAmd: null }> };
    expect([seen.transfer.totalAmd, seen.lines[0]!.costPriceAmd]).toEqual([null, null]);
    expect((await get(await (await shop()).as("owner"))).status).toBe(404);
  });

  it("prints a waybill without letting names break the page", async () => {
    const { storeId, main, second, milk, receive } = await shop();
    await receive([{ productId: milk.id, qty: 4 }]);
    const { id } = await transferGoods(storeId, { fromBranchId: main.id, toBranchId: second.id, lines: [{ productId: milk.id, qty: 2 }], author: "Կարեն" });
    const html = waybillHtml(await getTransfer(storeId, id), "ru", (key) => ct("ru", key));
    for (const part of ["Накладная на внутреннее перемещение № 1", "MILK &lt;ru&gt;", "Գյումրի", "600", "Отпустил: Կարեն"]) expect(html).toContain(part);
    expect(html).not.toContain("<ru>");
  });
});
