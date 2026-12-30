import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as countFile } from "../../app/api/counts/[id]/route";
import { GET as countList, POST as countSave } from "../../app/api/counts/route";
import { addStaff, applyStockBatch, getCount, ingestSyncEvents, listCounts, listDeliveries, listProducts, pullCatalog, registerStore, saveCount, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { dayOf } from "../period";
import { purchasesReport, stockReport } from "../reports";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

const MINUTE = 60_000;
let seq = 0;

async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Count ${n}`, ownerName: "Արամ", phone: `0774${String(n).padStart(5, "0")}`, email: `count${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const { storeId } = reg;
  const add = (sku: string, cost: number | null, qty: number) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: sku, adgCode: "1905", unit: "հատ", salePriceAmd: 500, costPriceAmd: cost, stockQty: qty } as never);
  const [milk, bread, water] = [await add("MILK", 300, 20), await add("BREAD", 100, 10), await add("WATER", null, 5)];
  const branch = (await pullCatalog(storeId)).branch!;
  const sell = (key: string, productId: string, qty: number, minutesAgo: number) => {
    const at = new Date(Date.now() - minutesAgo * MINUTE).toISOString();
    return ingestSyncEvents(storeId, [
      { id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "t", eventType: "SALE_COMPLETED", createdAt: at, status: "pending", attempts: 0, lastError: null, payload: { receiptId: `${storeId}-${key}`, shiftId: "sh", totalAmd: qty * 500, cashAmd: qty * 500, cardAmd: 0, createdAt: at, items: [{ rpid: 0, productId, qty, lineTotalAmd: qty * 500 }] } } as never,
    ]);
  };
  const stock = async () => Object.fromEntries((await listProducts(storeId)).map((p) => [p.sku, p.stockQty]));
  return { ...reg, milk, bread, water, branch, sell, stock };
}

describe("stock count", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("sets what was counted, keeps the rest, and writes down the shortage and the surplus", async () => {
    const s = await shop();
    const count = await saveCount(s.storeId, { batchId: "count-one", author: "Աննա", lines: [{ productId: s.milk.id, qty: 17, agoMs: 0 }, { productId: s.bread.id, qty: 12, agoMs: 0 }] });
    expect(count).toMatchObject({ number: "1", kind: "count", positions: 2, shortageAmd: 900, surplusAmd: 200, totalAmd: -700, author: "Աննա" });
    expect(await s.stock()).toEqual({ MILK: 17, BREAD: 12, WATER: 5 });
    const { rows } = await getCount(s.storeId, count.id);
    expect(rows.map((r) => [r.sku, r.beforeQty, r.qty, r.difference, r.differenceAmd])).toEqual([["MILK", 20, 17, -3, -900], ["BREAD", 10, 12, 2, 200]]);
    // повтор того же документа склад второй раз не трогает
    await expect(saveCount(s.storeId, { batchId: "count-one", lines: [{ productId: s.milk.id, qty: 1, agoMs: 0 }] })).rejects.toMatchObject({ message: "already_received" });
    expect((await saveCount(s.storeId, { lines: [{ productId: s.milk.id, qty: 17, agoMs: 0 }] })).number).toBe("2");
    expect((await listCounts(s.storeId)).map((c) => c.number).sort()).toEqual(["1", "2"]);
  });

  it("does not bring back to the shelf what was sold while they were counting", async () => {
    const s = await shop();
    await s.sell("before", s.milk.id, 2, 40);
    // молоко посчитали 30 минут назад: 18 штук, как в учёте; потом продали 3
    await s.sell("after", s.milk.id, 3, 10);
    // хлеб посчитали 5 минут назад, его продажа была раньше: в насчитанном её уже нет
    await s.sell("bread", s.bread.id, 4, 20);
    const count = await saveCount(s.storeId, { lines: [{ productId: s.milk.id, qty: 18, agoMs: 30 * MINUTE }, { productId: s.bread.id, qty: 6, agoMs: 5 * MINUTE }] });
    expect(await s.stock()).toEqual({ MILK: 15, BREAD: 6, WATER: 5 });
    expect(count).toMatchObject({ shortageAmd: 0, surplusAmd: 0 });
  });

  it("counts a delivery that came after the counting", async () => {
    const s = await shop();
    await applyStockBatch(s.storeId, { batchId: "late-goods", type: "receive", lines: [{ productId: s.milk.id, qty: 10 }] });
    await saveCount(s.storeId, { lines: [{ productId: s.milk.id, qty: 19, agoMs: 30 * MINUTE }] });
    expect((await s.stock()).MILK).toBe(29);
  });

  it("zeroes the goods nobody found only when asked, and never those sold out", async () => {
    const s = await shop();
    const lines = [{ productId: s.milk.id, qty: 20, agoMs: 0 }];
    await saveCount(s.storeId, { lines });
    expect(await s.stock()).toEqual({ MILK: 20, BREAD: 10, WATER: 5 });
    const count = await saveCount(s.storeId, { lines, zeroRest: true });
    expect(await s.stock()).toEqual({ MILK: 20, BREAD: 0, WATER: 0 });
    // у воды закупочной цены нет: в сумму недостачи она не входит
    expect(count).toMatchObject({ positions: 3, shortageAmd: 1000 });
  });

  it("stays out of purchases and shows up in the turnover", async () => {
    const s = await shop();
    await saveCount(s.storeId, { lines: [{ productId: s.milk.id, qty: 18, agoMs: 0 }] });
    const today = { from: dayOf(Date.now()), to: dayOf(Date.now()) };
    expect((await purchasesReport(s.storeId, today)).deliveries).toEqual([]);
    expect(await listDeliveries(s.storeId)).toEqual([]);
    expect((await pullCatalog(s.storeId)).suppliers).toEqual([]);
    expect((await stockReport(s.storeId, today)).find((r) => r.productId === s.milk.id)).toMatchObject({ openingQty: 20, countedQty: -2, closingQty: 18 });
  });

  it("refuses nonsense and another shop's goods", async () => {
    const [a, b] = [await shop(), await shop()];
    const line = { productId: a.milk.id, qty: 1, agoMs: 0 };
    for (const lines of [[], [{ ...line, qty: -1 }], [{ ...line, qty: Number.NaN }], [{ ...line, agoMs: -1 }], [line, line]]) await expect(saveCount(a.storeId, { lines })).rejects.toMatchObject({ message: "invalid_move" });
    await expect(saveCount(a.storeId, { lines: [{ ...line, agoMs: 8 * 24 * 60 * MINUTE }] })).rejects.toMatchObject({ message: "count_too_old" });
    await expect(saveCount(b.storeId, { lines: [line] })).rejects.toMatchObject({ message: "not_found" });
    expect((await a.stock()).MILK).toBe(20);
  });

  it("hides the sums from those who may not see the cost price, and gives the document in Excel", async () => {
    const s = await shop();
    const manager = await addStaff(s.organizationId, s.storeId, { name: "M", email: `count-m${seq}@shop.am`, password: "secret1", role: "manager" });
    const cashier = await addStaff(s.organizationId, s.storeId, { name: "C", email: `count-c${seq}@shop.am`, password: "secret1", role: "cashier" });
    const as = (userId: string, role: "owner" | "manager" | "cashier") => ({ authorization: `Bearer ${signSession({ userId, organizationId: s.organizationId, storeId: s.storeId, role, name: "Ով հաշվեց", branchId: null, terminalId: null, exp: Date.now() + MINUTE })}` });
    const saved = await countSave(new Request("https://x.test/api/counts", { method: "POST", headers: as(manager.id, "manager"), body: JSON.stringify({ lines: [{ productId: s.milk.id, qty: 15, agoMs: 0 }] }) }));
    const { count } = await saved.json();
    expect(count).toMatchObject({ number: "1", author: "Ով հաշվեց", shortageAmd: null, totalAmd: null });
    expect((await (await countList(new Request("https://x.test/api/counts", { headers: as(manager.id, "manager") }))).json()).counts[0].shortageAmd).toBeNull();
    expect((await countList(new Request("https://x.test/api/counts", { headers: as(cashier.id, "cashier") }))).status).toBe(403);
    const open = async (headers: Record<string, string>) => {
      const res = await countFile(new Request("https://x.test/api/counts/x?format=xlsx&locale=ru", { headers }), { params: Promise.resolve({ id: count.id }) });
      return strFromU8(unzipSync(new Uint8Array(await res.arrayBuffer()))["xl/worksheets/sheet1.xml"]!);
    };
    const full = await open(as(s.user.id, "owner"));
    expect(full).toContain("Инвентаризация № 1");
    expect(full).toContain("<v>-1500</v>");
    expect(await open(as(manager.id, "manager"))).not.toContain("1500");
  });
});
