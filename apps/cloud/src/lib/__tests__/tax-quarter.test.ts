import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/money/tax/route";
import { addStaff, applyStockBatch, getStore, ingestSyncEvents, listDeliveries, pullCatalog, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addExpense } from "../money";
import { dayOf, isQuarter, quarterOf, quarterPeriod, shiftQuarter } from "../period";
import { readXlsx } from "../product-import";
import { signSession } from "../session";
import { adminDeleteStore } from "../store-delete";
import { returnToSupplier } from "../suppliers";
import { leftBefore, quarterTax, saveTaxQuarter, setTaxRegime } from "../tax-quarter";
import { MAKE_TAX, turnoverTax } from "../turnover-tax";

const TODAY = dayOf(Date.now());
const NOW = quarterOf(TODAY);
const BEFORE = shiftQuarter(NOW, -1);

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Tax ${n}`, ownerName: "Owner", phone: `0776${String(n).padStart(5, "0")}`, email: `tax${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, stockQty: 0 } as never);
  await pullCatalog(storeId);
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  await ingestSyncEvents(storeId, [ev("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: reg.user.id, openingCashAmd: 0, openedAt: new Date(Date.now() - 1000).toISOString() })]);
  const sell = (key: string, qty: number) =>
    ingestSyncEvents(storeId, [
      ev(key, "SALE_COMPLETED", {
        receiptId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, totalAmd: qty * 500, cashAmd: qty * 500, cardAmd: 0, createdAt: new Date().toISOString(), fiscal: { rseq: 1, crn: "31000000", fiscal: "F" },
        items: [{ rpid: 0, productId: milk.id, productName: "x", adgCode: "0401", dep: 1, unit: "հատ", qty, unitPriceAmd: 500, discountAmd: 0, lineTotalAmd: qty * 500 }],
      }),
    ]);
  const receive = async (batchId: string, qty: number, number: string, date: string | null = null) => {
    await applyStockBatch(storeId, { batchId, type: "receive", lines: [{ productId: milk.id, qty, costPriceAmd: 300 }], delivery: { supplier: "Աշտարակ Կաթ", number, date }, author: "Owner" } as never);
    return (await listDeliveries(storeId)).find((d) => d.id.endsWith(batchId))!.id;
  };
  const as = async (role: "owner" | "manager" | "accountant" | "cashier" | "warehouse") => {
    const id = role === "owner" ? reg.user.id : (await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-t${n}@shop.am`, password: "secret1", role })).id;
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: id, organizationId: reg.organizationId, storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  return { ...reg, milk, sell, receive, as };
}

describe("turnover tax of a shop", () => {
  it("takes 10 % minus 9.5 % of documented costs, never below 1 %, and carries the rest over", () => {
    expect(turnoverTax(10_000_000, 7_000_000)).toEqual({ grossAmd: 1_000_000, cutAmd: 665_000, taxAmd: 335_000, leftAmd: 0, atFloor: false });
    expect(turnoverTax(10_000_000, 0)).toMatchObject({ taxAmd: 1_000_000, leftAmd: 0 });
    // 9,5 % от 12 млн это 1,14 млн, вычесть можно только 900 тысяч
    const full = turnoverTax(10_000_000, 12_000_000);
    expect(full).toMatchObject({ cutAmd: 900_000, taxAmd: 100_000, atFloor: true });
    expect(full.leftAmd).toBeCloseTo(12_000_000 - 900_000 / 0.095, 1);
    // продаж не было: расход целиком переходит дальше
    expect(turnoverTax(0, 500_000)).toEqual({ grossAmd: 0, cutAmd: 0, taxAmd: 0, leftAmd: 500_000, atFloor: true });
    expect(turnoverTax(0, 0)).toMatchObject({ taxAmd: 0, leftAmd: 0, atFloor: false });
    expect(turnoverTax(-100, -100)).toMatchObject({ taxAmd: 0, leftAmd: 0 });
  });

  it("takes 7 % minus 5 % from own production, never below 3 %", () => {
    expect(turnoverTax(10_000_000, 4_000_000, MAKE_TAX)).toEqual({ grossAmd: 700_000, cutAmd: 200_000, taxAmd: 500_000, leftAmd: 0, atFloor: false });
    // 5 % от 9 млн это 450 тысяч, вычесть можно только 400
    expect(turnoverTax(10_000_000, 9_000_000, MAKE_TAX)).toEqual({ grossAmd: 700_000, cutAmd: 400_000, taxAmd: 300_000, leftAmd: 1_000_000, atFloor: true });
  });

  it("knows the days of a quarter", () => {
    expect(["2027-01-01", "2027-03-31", "2027-04-01", "2027-12-31"].map(quarterOf)).toEqual(["2027-1", "2027-1", "2027-2", "2027-4"]);
    expect(quarterPeriod("2026-4")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(quarterPeriod("2027-1")).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    expect([shiftQuarter("2027-1", -1), shiftQuarter("2026-4", 1), shiftQuarter("2027-1", -5)]).toEqual(["2026-4", "2027-1", "2025-4"]);
    expect(["2024-4", "2025-1", "2027-5", "2027-0", null].map(isQuarter)).toEqual([false, true, false, false, false]);
  });
});

describe("quarter of a real shop", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync();
  });

  it("counts purchases with a document number, the rest only when a person says so", async () => {
    const s = await shop();
    await s.receive("with-number", 100, "A-1", TODAY);
    const plain = await s.receive("no-number-1", 50, "", TODAY);
    await s.sell("s1", 100);
    let tax = await quarterTax(s.storeId, NOW);
    expect(tax).toMatchObject({ salesAmd: 50_000, baseAmd: 50_000, purchasesAmd: 30_000, uncountedAmd: 15_000, grossAmd: 5000, cutAmd: 2850, taxAmd: 2150, couldSaveAmd: 1425, open: true });
    await saveTaxQuarter(s.storeId, { quarter: NOW, mark: { id: plain, counted: true } }, "Бухгалтер");
    tax = await quarterTax(s.storeId, NOW);
    expect(tax).toMatchObject({ purchasesAmd: 45_000, uncountedAmd: 0, taxAmd: 725, totalTaxAmd: 725, make: null, couldSaveAmd: 0 });
  });

  it("puts a purchase into the quarter of its document and takes returns to the supplier off", async () => {
    const s = await shop();
    const old = await s.receive("old-invoice", 10, "B-7", quarterPeriod(BEFORE).to);
    await returnToSupplier(s.storeId, old, { batchId: "send-back", lines: [{ productId: s.milk.id, qty: 4 }], author: "Owner" });
    expect((await quarterTax(s.storeId, BEFORE)).purchasesAmd).toBe(3000);
    expect((await quarterTax(s.storeId, NOW)).purchases.map((p) => [p.amountAmd, p.counted])).toEqual([[-1200, true]]);
    // приход сняли с расчёта: его возврат расход тоже не уменьшает, даже в другом квартале
    await saveTaxQuarter(s.storeId, { quarter: BEFORE, mark: { id: old, counted: false } }, "x");
    expect((await quarterTax(s.storeId, NOW)).purchases.map((p) => p.counted)).toEqual([false]);
    expect((await quarterTax(s.storeId, NOW)).couldSaveAmd).toBe(0);
  });

  it("adds what a person typed and only the costs that have documents", async () => {
    const s = await shop();
    await s.sell("s1", 200);
    await addExpense(s.storeId, { kind: "rent", amountAmd: 20_000, method: "bank" }, "Owner");
    await addExpense(s.storeId, { kind: "salary", amountAmd: 7000, method: "cash" }, "Owner");
    await addExpense(s.storeId, { kind: "taxes", amountAmd: 999, method: "bank" }, "Owner");
    expect((await quarterTax(s.storeId, NOW)).expenses).toEqual([{ kind: "rent", amountAmd: 20_000, counted: false, use: "none" }, { kind: "salary", amountAmd: 7000, counted: false, use: "none" }]);
    await saveTaxQuarter(s.storeId, { quarter: NOW, extraSalesAmd: 100_000, extraCostsAmd: 5000 }, "x");
    await saveTaxQuarter(s.storeId, { quarter: NOW, carriedAmd: 1000, kind: { id: "rent", counted: true } }, "x");
    expect(await quarterTax(s.storeId, NOW)).toMatchObject({ baseAmd: 200_000, expensesAmd: 20_000, costsAmd: 26_000, taxAmd: 20_000 - 2470 });
    await saveTaxQuarter(s.storeId, { quarter: NOW, kind: { id: "rent", counted: false } }, "x");
    expect((await quarterTax(s.storeId, NOW)).costsAmd).toBe(6000);
    for (const wrong of [{ carriedAmd: -1 }, { extraSalesAmd: Number.NaN }, { kind: { id: "taxes" as const, counted: true } }, { mark: { id: "alien", counted: true } }]) {
      await expect(saveTaxQuarter(s.storeId, { quarter: NOW, ...wrong }, "x")).rejects.toThrow();
    }
    await expect(saveTaxQuarter(s.storeId, { quarter: shiftQuarter(NOW, 1) }, "x")).rejects.toThrow("invalid_period");
  });

  it("offers what the last quarter left and deletes everything with the shop", async () => {
    const s = await shop();
    await saveTaxQuarter(s.storeId, { quarter: BEFORE, extraSalesAmd: 1000, extraCostsAmd: 50_000 }, "x");
    const left = await leftBefore(s.storeId, NOW);
    expect(left.trade).toBeCloseTo(50_000 - 90 / 0.095, 1);
    expect(left.make).toBe(0);
    expect((await quarterTax(s.storeId, NOW)).carriedAmd).toBe(0);
    await adminDeleteStore(s.storeId, `Tax ${seq}`);
    expect(await getStore(s.storeId)).toBeFalsy();
  });

  it("is open to the owner and the accountant only, gives Excel, and waits for the right regime", async () => {
    const s = await shop();
    await s.receive("with-number", 10, "A-1", TODAY);
    await s.sell("s1", 10);
    const url = `https://x.test/api/money/tax?quarter=${NOW}&locale=ru`;
    const post = async (role: Parameters<typeof s.as>[0], body: object) => POST(new Request("https://x.test/api/money/tax", { method: "POST", headers: await s.as(role), body: JSON.stringify(body) }));
    for (const role of ["manager", "cashier", "warehouse"] as const) {
      expect((await GET(new Request(url, { headers: await s.as(role) }))).status, role).toBe(403);
      expect((await POST(new Request("https://x.test/api/money/tax", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))).status).toBe(401);
    }
    expect((await post("accountant", { action: "save", quarter: NOW, carriedAmd: 1000 })).status).toBe(200);
    const headers = await s.as("owner");
    expect(await (await GET(new Request(url, { headers }))).json()).toMatchObject({ regime: "turnover", report: { salesAmd: 5000, carriedAmd: 1000, costsAmd: 4000, taxAmd: 120 } });
    const book = readXlsx(Buffer.from(await (await GET(new Request(`${url}&format=xlsx`, { headers }))).arrayBuffer()));
    expect(book.flat()).toEqual(expect.arrayContaining(["Налог к уплате", "120"]));
    expect((await GET(new Request(`https://x.test/api/money/tax?quarter=${shiftQuarter(NOW, 1)}`, { headers }))).status).toBe(400);
    await setTaxRegime(s.storeId, "vat");
    expect(await (await GET(new Request(url, { headers }))).json()).toMatchObject({ regime: "vat", report: null });
    expect((await GET(new Request(`${url}&format=xlsx`, { headers }))).status).toBe(400);
    await expect(setTaxRegime(s.storeId, "none")).rejects.toThrow();
  });
});
