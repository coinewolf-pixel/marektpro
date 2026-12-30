import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { GET } from "../../app/api/reports/route";
import { POST as desktopLogin } from "../../app/api/desktop/login/route";
import { addStaff, applyStockBatch, cancelDelivery, ingestSyncEvents, listDeliveries, listDesktopStaff, listStoreBranches, pullCatalog, registerStore, setStaffRole, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addDays, dayOf, isDay, periodOf } from "../period";
import { readXlsx } from "../product-import";
import { goodsLines } from "../report-tables";
import { purchasesReport, salesReport, stockReport } from "../reports";
import { signSession } from "../session";
import { emptyDatabase } from "../types";
import { writeXlsx } from "../xlsx-write";

const TODAY = dayOf(Date.now());
const YESTERDAY = addDays(TODAY, -1);
/** Время внутри дня по Еревану. */
const at = (day: string, time: string) => new Date(`${day}T${time}:00+04:00`).toISOString();

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Report ${n}`, ownerName: "Owner", phone: `0773${String(n).padStart(5, "0")}`, email: `report${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const { storeId } = reg;
  const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, stockQty: 0, brand: "Աշտարակ" } as never);
  const bread = await upsertProduct(storeId, { sku: "BREAD", nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", unit: "հատ", salePriceAmd: 250, stockQty: 0 } as never);
  const branch = (await pullCatalog(storeId)).branch!;
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: at(TODAY, "00:00"), status: "pending", attempts: 0, lastError: null }) as never;
  await ingestSyncEvents(storeId, [ev("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: reg.user.id, openingCashAmd: 0, openedAt: at(YESTERDAY, "09:00") })]);
  const sale = (key: string, when: string, items: Array<{ product: { id: string }; qty: number; total: number; discount?: number; dep?: number; adg?: string }>, card = 0) => {
    const totalAmd = items.reduce((s, i) => s + i.total, 0);
    return ingestSyncEvents(storeId, [
      ev(key, "SALE_COMPLETED", {
        receiptId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, totalAmd, cashAmd: totalAmd - card, cardAmd: card, createdAt: when, fiscal: { rseq: 100 + Number(key.slice(1)), crn: "31000000", fiscal: "F" },
        items: items.map((i, rpid) => ({ rpid, productId: i.product.id, productName: "x", adgCode: i.adg ?? (i.product.id === milk.id ? "0401" : "1905"), dep: i.dep ?? 1, unit: "հատ", qty: i.qty, unitPriceAmd: Math.round(i.total / i.qty), discountAmd: i.discount ?? 0, lineTotalAmd: i.total })),
      }),
    ]);
  };
  const giveBack = (key: string, when: string, original: string, qty: number, refund: number) =>
    ingestSyncEvents(storeId, [
      ev(key, "RETURN_COMPLETED", {
        receiptId: `${storeId}-${key}`, originalReceiptId: `${storeId}-${original}`, shiftId: `${storeId}-sh`, refundAmount: refund, split: { cashAmountForReturn: refund, cardAmountForReturn: 0 }, createdAt: when,
        fiscal: { rseq: 100 + Number(key.slice(1)), crn: "31000000", fiscal: "F" }, items: [{ rpid: 0, quantity: qty, lineRefundAmd: refund }],
      }),
    ]);
  const ids: Record<string, string> = { owner: reg.user.id };
  type Who = "owner" | "manager" | "accountant" | "cashier";
  // роль сервер берёт из списка сотрудников, поэтому человек должен быть настоящим
  const ask = async (query: string, role: Who = "owner") => {
    ids[role] ??= (await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-r${n}@shop.am`, password: "secret1", role })).id;
    const token = signSession({ userId: ids[role]!, organizationId: reg.organizationId, storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 });
    return GET(new Request(`https://x.test/api/reports?${query}`, { headers: { authorization: `Bearer ${token}` } }));
  };
  return { ...reg, milk, bread, branch, sale, giveBack, ask };
}

const both = { from: YESTERDAY, to: TODAY };

describe("reports for the accountant", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("adds up days by Yerevan time, cash and card less returns, and the profit by the cost on the day of sale", async () => {
    const s = await shop();
    // 23:30 вчера и 00:30 сегодня по Еревану: по UTC это один и тот же день
    await s.sale("s1", at(YESTERDAY, "23:30"), [{ product: s.milk, qty: 2, total: 1000 }]);
    await s.sale("s2", at(TODAY, "00:30"), [{ product: s.milk, qty: 1, total: 450, discount: 50 }, { product: s.bread, qty: 2, total: 500 }], 450);
    // закупка подорожала: прибыль прошлых продаж не меняется
    await upsertProduct(s.storeId, { ...s.milk, costPriceAmd: 420 } as never);
    await s.giveBack("r3", at(TODAY, "00:40"), "s1", 1, 500);

    const report = await salesReport(s.storeId, both, null, "ru");
    expect(report.totals).toMatchObject({ receipts: 3, salesAmd: 1950, returnsAmd: 500, netAmd: 1450, cashAmd: 1000, cardAmd: 450, discountAmd: 50 });
    // молоко: 2 + 1 − 1 = 2 шт. по 300; у хлеба закупочной цены нет
    expect(report.totals).toMatchObject({ costAmd: 600, profitAmd: 350, noCostAmd: 500 });
    expect(report.days.map((d) => [d.day, d.salesAmd, d.returnsAmd, d.netAmd, d.firstRseq, d.lastRseq])).toEqual([
      [TODAY, 950, 500, 450, 102, 103],
      [YESTERDAY, 1000, 0, 1000, 101, 101],
    ]);
    expect(report.cashiers).toEqual([{ cashierId: s.user.id, name: "Owner", salesAmd: 1950, returnsAmd: 500, discountAmd: 50, netAmd: 1450 }]);
    const milk = report.goods.find((g) => g.productId === s.milk.id)!;
    expect(milk).toMatchObject({ soldQty: 3, returnedQty: 1, netAmd: 950, costAmd: 600, profitAmd: 350 });
    expect(report.goods.find((g) => g.productId === s.bread.id)).toMatchObject({ netAmd: 500, costAmd: null, profitAmd: null });
    expect(goodsLines(report.goods, "adg", "ru", (u) => u).map((l) => [l.name, l.netAmd, l.profitAmd])).toEqual([["0401", 950, 350], ["1905", 500, null]]);
    // один день: чужие продажи в него не попадают
    expect((await salesReport(s.storeId, { from: YESTERDAY, to: YESTERDAY })).totals.netAmd).toBe(1000);
  });

  it("shows how the stock moved: opening + in − out = closing", async () => {
    const s = await shop();
    const lines = (qty: number, product = s.milk) => [{ productId: product.id, qty }];
    await applyStockBatch(s.storeId, { batchId: "first-delivery", type: "receive", lines: lines(20), delivery: { supplier: "Աշտարակ", number: "A-1", date: null } as never });
    await applyStockBatch(s.storeId, { batchId: "wrong-delivery", type: "receive", lines: lines(7), delivery: { supplier: "Ошибка", number: "A-2", date: null } as never });
    await cancelDelivery(s.storeId, (await listDeliveries(s.storeId)).find((d) => d.number === "A-2")!.id);
    await s.sale("s1", new Date().toISOString(), [{ product: s.milk, qty: 3, total: 1500 }]);
    await s.giveBack("r2", new Date().toISOString(), "s1", 1, 500);
    await applyStockBatch(s.storeId, { batchId: "broken-goods", type: "writeoff", lines: lines(2) });
    // по учёту 16, насчитали 15: недостача одна штука
    await applyStockBatch(s.storeId, { batchId: "count-goods", type: "inventory", lines: lines(15) });
    const today = { from: TODAY, to: TODAY };
    const row = (await stockReport(s.storeId, today)).find((r) => r.productId === s.milk.id)!;
    expect(row).toMatchObject({ openingQty: 0, receivedQty: 20, returnedQty: 1, soldQty: 3, writtenOffQty: 2, countedQty: -1, closingQty: 15, closingCostAmd: 4500, closingSaleAmd: 7500, approx: false });
    // вчера склад был пуст, хотя сегодня на нём товар
    const before = (await stockReport(s.storeId, { from: YESTERDAY, to: YESTERDAY })).find((r) => r.productId === s.milk.id)!;
    expect(before).toMatchObject({ openingQty: 0, receivedQty: 0, closingQty: 0 });
    // отменённый приход в закупки не входит
    const bought = await purchasesReport(s.storeId, today);
    expect(bought.suppliers).toEqual([{ supplier: "Աշտարակ", deliveries: 1, totalAmd: 6000 }]);
    expect(bought.deliveries).toHaveLength(1);
  });

  it("keeps another shop, another branch and the cost price to those who may see them", async () => {
    const [a, b] = [await shop(), await shop()];
    await a.sale("s1", new Date().toISOString(), [{ product: a.milk, qty: 1, total: 500 }]);
    await b.sale("s1", new Date().toISOString(), [{ product: b.milk, qty: 4, total: 2000 }]);
    const today = `from=${TODAY}&to=${TODAY}`;
    expect((await (await a.ask(today)).json()).totals.netAmd).toBe(500);
    expect((await (await a.ask(`${today}&branchId=${b.branch.id}`)).json()).totals.netAmd).toBe(0);
    expect((await (await a.ask(`${today}&branchId=${(await listStoreBranches(a.storeId))[0]!.id}`)).json()).totals.netAmd).toBe(500);
    const seen = await (await a.ask(today, "manager")).json();
    expect(seen.totals).toMatchObject({ netAmd: 500, costAmd: null, profitAmd: null });
    expect(JSON.stringify(await (await a.ask(`${today}&view=stock`, "manager")).json())).not.toContain('"costPriceAmd":300');
    expect((await a.ask(`${today}&view=purchases`, "manager")).status).toBe(403);
    expect((await a.ask(today, "cashier")).status).toBe(403);
    for (const bad of ["", "from=2026-02-30&to=2026-03-01", `from=${TODAY}&to=${YESTERDAY}`, "from=2020-01-01&to=2026-01-01"]) expect((await a.ask(bad)).status, bad).toBe(400);
  });

  it("gives the same numbers in Excel, and as numbers", async () => {
    const s = await shop();
    await s.sale("s1", new Date().toISOString(), [{ product: s.milk, qty: 2.5, total: 1250.5 }]);
    const file = async (role: "owner" | "manager") => Buffer.from(await (await s.ask(`from=${TODAY}&to=${TODAY}&format=xlsx&locale=ru`, role)).arrayBuffer());
    const owner = await file("owner");
    const sheets = unzipSync(new Uint8Array(owner));
    const names = strFromU8(sheets["xl/workbook.xml"]!);
    for (const name of ["Сводка", "По дням", "По товарам", "Оборот склада", "Закупки", "Накладные"]) expect(names).toContain(`"${name}"`);
    expect(strFromU8(sheets["xl/worksheets/sheet3.xml"]!)).toContain("<v>1250.5</v>");
    expect(readXlsx(owner).flat()).toContain("Выручка");
    const manager = Object.values(unzipSync(new Uint8Array(await file("manager")))).map((f) => strFromU8(f)).join("");
    expect(manager).not.toContain("Себестоимость");
    expect(manager).not.toContain("Закупки");
  });

  it("lets only the owner appoint an accountant, and keeps the accountant away from the till", async () => {
    const s = await shop();
    const owner = { userId: s.user.id, role: "owner" as const, organizationId: s.organizationId };
    const book = await addStaff(s.organizationId, s.storeId, { name: "Հաշվապահ", email: `book${seq}@shop.am`, password: "secret1", role: "accountant" });
    expect(book.branchId).toBeNull();
    expect((await listDesktopStaff(s.storeId)).map((u) => u.nameRu)).toEqual(["Owner"]);
    const res = await desktopLogin(new Request("https://x.test/api/desktop/login", { method: "POST", body: JSON.stringify({ email: `book${seq}@shop.am`, password: "secret1" }) }));
    expect(res.status).toBe(403);
    const manager = await addStaff(s.organizationId, s.storeId, { name: "M", email: `mgr${seq}@shop.am`, password: "secret1", role: "manager" });
    const boss = { userId: manager.id, role: "manager" as const, organizationId: s.organizationId };
    await expect(setStaffRole(boss, book.id, "warehouse")).rejects.toMatchObject({ message: "forbidden" });
    const cashier = await addStaff(s.organizationId, s.storeId, { name: "C", email: `cash${seq}@shop.am`, password: "secret1", role: "warehouse" });
    await expect(setStaffRole(boss, cashier.id, "accountant")).rejects.toMatchObject({ message: "forbidden" });
    expect(await setStaffRole(owner, cashier.id, "accountant")).toMatchObject({ role: "accountant", branchId: null });
    expect((await setStaffRole(owner, cashier.id, "warehouse")).branchId).toBe(s.branch.id);
  });
});

describe("periods", () => {
  it("counts them by the Yerevan calendar", () => {
    // 1 января 2027, 01:00 в Ереване: по UTC ещё старый год
    const now = Date.parse("2026-12-31T21:00:00Z");
    expect(periodOf("today", now)).toEqual({ from: "2027-01-01", to: "2027-01-01" });
    expect(periodOf("yesterday", now)).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(periodOf("lastMonth", now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodOf("week", now)).toEqual({ from: "2026-12-28", to: "2027-01-01" });
    expect(periodOf("quarter", Date.parse("2026-12-30T12:00:00Z"))).toEqual({ from: "2026-10-01", to: "2026-12-30" });
    expect(periodOf("year", now).from).toBe("2027-01-01");
    expect([isDay("2026-02-29"), isDay("2028-02-29"), isDay("29.02.2028"), isDay(null)]).toEqual([false, true, false, false]);
  });
});

describe("Excel writer", () => {
  it("escapes text, keeps formulas as text and never repeats a sheet name", () => {
    const sheet = { name: "A/B:*", title: ["«Շ» & <co>"], columns: [{ label: "x", kind: "text" as const }, { label: "y", kind: "money" as const }], rows: [["=1+1", 5.25], ["\u0001ok", null]] };
    const files = unzipSync(writeXlsx([sheet, sheet]));
    const xml = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain("«Շ» &amp; &lt;co&gt;");
    expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1</t>');
    expect(xml).not.toContain("\u0001");
    expect(strFromU8(files["xl/workbook.xml"]!)).toMatch(/name="A B" .*name="A B 2"/);
  });
});
