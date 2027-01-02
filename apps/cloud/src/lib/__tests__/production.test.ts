import path from "node:path";
import { buildPackLabelsHtml } from "@marketpro/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as me } from "../../app/api/auth/me/route";
import { DELETE, GET as one } from "../../app/api/production/[id]/route";
import { GET, POST } from "../../app/api/production/route";
import { adminUpdateStore } from "../admin";
import { addStaff, applyStockBatch, createBranch, ingestSyncEvents, listProducts, listStoreBranches, listTillProducts, pullCatalog, registerStore, upsertProduct } from "../domain";
import { listExpiring } from "../expiry";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readJournal } from "../journal";
import { addExpense } from "../money";
import { orderList } from "../order-list";
import { compositionOf, expiryOf, packLabel } from "../pack-label";
import { dayOf, quarterOf } from "../period";
import { cancelProduction, deleteRecipe, getProduction, listProduction, listRecipes, makesOwnGoods, produce, saveLabel, saveRecipe } from "../production";
import { stockReport } from "../reports";
import { signSession } from "../session";
import { listSuppliers } from "../suppliers";
import { quarterTax, saveTaxQuarter } from "../tax-quarter";
import { transferGoods, cancelTransfer } from "../transfers";

const TODAY = dayOf(Date.now());
const NOW = quarterOf(TODAY);
const DAY = 86_400_000;
let seq = 0;

/** Пекарня: хлеб из муки и дрожжей, рядом чужой сок. */
async function bakery() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Bake ${n}`, ownerName: "Աննա", phone: `0775${String(n).padStart(5, "0")}`, email: `bake${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  await adminUpdateStore(storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 } as never);
  const main = (await listStoreBranches(storeId))[0]!;
  const card = (sku: string, unit: string, salePriceAmd: number, more: object = {}) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: `${sku} ru`, adgCode: "1905", unit, salePriceAmd, barcodes: [], ...more } as never);
  const bread = await card("BREAD", "հատ", 300);
  const juice = await card("JUICE", "հատ", 500, { barcodes: [`48600${n}777`] });
  const flour = await card("FLOUR", "կգ", 0, { isMaterial: true });
  const yeast = await card("YEAST", "կգ", 0, { isMaterial: true });
  const receive = (batchId: string, number: string, lines: Array<{ productId: string; qty: number; costPriceAmd: number }>) => applyStockBatch(storeId, { batchId, type: "receive", branchId: main.id, lines, delivery: { supplier: "Ջրաղաց", number, date: TODAY }, author: "Owner" } as never);
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  await pullCatalog(storeId);
  await ingestSyncEvents(storeId, [ev("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: reg.user.id, openingCashAmd: 0, openedAt: new Date(Date.now() - 40 * DAY).toISOString() })]);
  const sell = (key: string, product: { id: string; salePriceAmd: number }, qty: number, daysAgo = 0) =>
    ingestSyncEvents(storeId, [ev(key, "SALE_COMPLETED", {
      receiptId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, totalAmd: qty * product.salePriceAmd, cashAmd: qty * product.salePriceAmd, cardAmd: 0, createdAt: new Date(Date.now() - daysAgo * DAY).toISOString(), fiscal: { rseq: 1, crn: "31000000", fiscal: "F" },
      items: [{ rpid: 0, productId: product.id, productName: "x", adgCode: "1905", dep: 1, unit: "հատ", qty, unitPriceAmd: product.salePriceAmd, discountAmd: 0, lineTotalAmd: qty * product.salePriceAmd }],
    })]);
  const as = async (role: "owner" | "manager" | "cashier" | "warehouse", branchId: string | null = null) => {
    const person = role === "owner" ? reg.user : await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-b${n}-${Math.random()}@shop.am`, password: "secret1", role });
    return { "content-type": "application/json", authorization: `Bearer ${signSession({ userId: person.id, organizationId: reg.organizationId, storeId, role, name: role, branchId, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  const stock = async (branchId: string = main.id) => Object.fromEntries((await listProducts(storeId, branchId)).map((p) => [p.sku, p.stockQty]));
  /** 50 кг муки по 300 и 1 кг дрожжей по 2000 дают 100 хлебов: 170 драмов за хлеб. */
  const recipe = (shelfDays: number | null = 2) => saveRecipe(storeId, { productId: bread.id, yieldQty: 100, shelfDays, lines: [{ productId: flour.id, qty: 50 }, { productId: yeast.id, qty: 1 }] });
  return { ...reg, main, bread, juice, flour, yeast, receive, sell, as, stock, recipe };
}
const post = (headers: HeadersInit, body: object) => POST(new Request("http://x/api/production", { method: "POST", headers, body: JSON.stringify(body) }));
const at = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync();
});

describe("own production", () => {
  it("brings the bread in, takes the flour out and counts what one loaf costs", async () => {
    const s = await bakery();
    await s.receive("flour-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }]);
    await s.recipe();
    const doc = { batchId: "bake-0001", lines: [{ productId: s.bread.id, qty: 40 }, { productId: s.bread.id, qty: 10 }] };
    expect(await produce(s.storeId, doc)).toMatchObject({ number: "1", totalAmd: 8500, positions: 1, kind: "production" });
    await expect(produce(s.storeId, doc)).rejects.toThrow("already_made");
    expect(await s.stock()).toEqual({ BREAD: 50, JUICE: 0, FLOUR: 75, YEAST: 2.5 });
    expect((await listProducts(s.storeId)).find((p) => p.id === s.bread.id)!.costPriceAmd).toBe(170);
    expect((await listExpiring(s.storeId, 30, s.main.id)).map((r) => [r.daysLeft, r.leftQty])).toEqual([[2, 50]]);
    const seen = await getProduction(s.storeId, (await listProduction(s.storeId, null))[0]!.id);
    expect([seen.made, seen.used].map((rows) => rows.map((r) => [r.nameHy, r.qty]))).toEqual([[["BREAD", 50]], [["FLOUR", 25], ["YEAST", 0.5]]]);
  });

  it("does not stop the baker when the flour has run out, and never invents a cost", async () => {
    const s = await bakery();
    await s.recipe(null);
    await produce(s.storeId, { lines: [{ productId: s.bread.id, qty: 10 }] });
    expect(await s.stock()).toEqual({ BREAD: 10, JUICE: 0, FLOUR: -5, YEAST: -0.1 });
    expect((await listProducts(s.storeId)).find((p) => p.id === s.bread.id)!.costPriceAmd ?? null).toBeNull();
    expect((await listRecipes(s.storeId, null))[0]).toMatchObject({ unitCostAmd: null, stockQty: 10 });
    expect(await listExpiring(s.storeId, 30, s.main.id)).toEqual([]);
    for (const wrong of [[], [{ productId: s.bread.id, qty: 0 }], [{ productId: s.bread.id, qty: -1 }], [{ productId: s.juice.id, qty: 1 }], [{ productId: "alien", qty: 1 }]]) await expect(produce(s.storeId, { lines: wrong }), JSON.stringify(wrong)).rejects.toThrow();
    expect((await s.stock()).BREAD).toBe(10);
  });

  it("puts everything back once when the record was a mistake", async () => {
    const s = await bakery();
    await s.receive("flour-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }]);
    await s.recipe();
    const { id } = await produce(s.storeId, { lines: [{ productId: s.bread.id, qty: 50 }] });
    await cancelProduction(s.storeId, id, null);
    await cancelProduction(s.storeId, id, null);
    expect(await s.stock()).toEqual({ BREAD: 0, JUICE: 0, FLOUR: 100, YEAST: 3 });
    expect(await listExpiring(s.storeId, 30, s.main.id)).toEqual([]);
    expect((await listProduction(s.storeId, null))[0]!.canceledAt).toBeTruthy();
    const rows = Object.fromEntries((await stockReport(s.storeId, { from: TODAY, to: TODAY })).map((r) => [r.nameHy, [r.openingQty, r.madeQty, r.writtenOffQty, r.closingQty]]));
    expect([rows.BREAD ?? [0, 0, 0, 0], rows.FLOUR]).toEqual([[0, 0, 0, 0], [0, 0, 0, 100]]);
  });

  it("refuses a recipe that makes no sense and changes the old one instead of adding a second", async () => {
    const s = await bakery();
    const good = { productId: s.bread.id, yieldQty: 100, shelfDays: null, lines: [{ productId: s.flour.id, qty: 50 }] };
    for (const wrong of [{ yieldQty: 0 }, { yieldQty: Number.NaN }, { lines: [] }, { lines: [{ productId: s.bread.id, qty: 1 }] }, { lines: [{ productId: "alien", qty: 1 }] }, { lines: [{ productId: s.flour.id, qty: -1 }] }, { shelfDays: -1 }, { productId: "alien" }]) {
      await expect(saveRecipe(s.storeId, { ...good, ...wrong }), JSON.stringify(wrong)).rejects.toThrow();
    }
    expect(await makesOwnGoods(s.storeId)).toBe(false);
    await saveRecipe(s.storeId, good);
    await saveRecipe(s.storeId, { ...good, yieldQty: 90 });
    const rows = await listRecipes(s.storeId, null);
    expect(rows.map((r) => r.yieldQty)).toEqual([90]);
    expect(await makesOwnGoods(s.storeId)).toBe(true);
    await deleteRecipe(s.storeId, rows[0]!.id);
    expect([await listRecipes(s.storeId, null), await makesOwnGoods(s.storeId)]).toEqual([[], false]);
  });

  it("says how much is usually sold on this day of the week", async () => {
    const s = await bakery();
    await s.recipe();
    expect((await listRecipes(s.storeId, null))[0]!.usualQty).toBeNull();
    await s.sell("w1", s.bread, 30, 7);
    await s.sell("w2", s.bread, 50, 14);
    // другой день недели и сегодняшние продажи в «обычно» не входят
    await s.sell("other", s.bread, 999, 6);
    await s.sell("today", s.bread, 5);
    expect((await listRecipes(s.storeId, null))[0]!.usualQty).toBe(40);
    await s.sell("w4", s.bread, 40, 28);
    expect((await listRecipes(s.storeId, null))[0]!.usualQty).toBe(30);
  });

  it("hides raw material from the till and asks to order flour, not bread", async () => {
    const s = await bakery();
    await s.receive("flour-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }]);
    await s.recipe();
    await produce(s.storeId, { lines: [{ productId: s.bread.id, qty: 190 }] });
    await s.sell("s1", s.bread, 185);
    const till = (await pullCatalog(s.storeId)).products as Array<{ sku: string; isActive: boolean }>;
    expect(Object.fromEntries(till.map((p) => [p.sku, p.isActive]))).toEqual({ BREAD: true, JUICE: true, FLOUR: false, YEAST: false });
    expect((await listTillProducts(s.storeId)).products.map((p) => p.sku).sort()).toEqual(["BREAD", "JUICE"]);
    const cards = await listProducts(s.storeId);
    expect(cards.find((p) => p.id === s.bread.id)!.tillCode).toBeTruthy();
    expect(cards.find((p) => p.id === s.flour.id)!.tillCode ?? null).toBeNull();
    const asked = (await orderList(s.storeId, 7, null)).flatMap((g) => g.rows.map((l) => l.nameHy));
    expect(asked).toContain("FLOUR");
    expect(asked).not.toContain("BREAD");
  });

  it("is neither a purchase nor a debt, and the owner sees who baked", async () => {
    const s = await bakery();
    await s.receive("flour-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }]);
    await s.recipe();
    const before = [(await quarterTax(s.storeId, NOW)).purchases, await listSuppliers(s.storeId)];
    expect((await post(await s.as("warehouse"), { action: "produce", lines: [{ productId: s.bread.id, qty: 50 }] })).status).toBe(200);
    expect([(await quarterTax(s.storeId, NOW)).purchases, await listSuppliers(s.storeId)]).toEqual(before);
    const { rows } = await readJournal(s.storeId, { from: TODAY, to: TODAY }, "ru");
    expect(rows.find((r) => r.kind === "production")).toMatchObject({ who: "warehouse", amountAmd: 8500 });
  });
});

describe("tax of a shop that makes its own goods", () => {
  it("counts own bread at 7 % and the juice of others at 10 %, each with its own costs", async () => {
    const s = await bakery();
    // в одной накладной сырьё и чужой товар: 36 000 и 12 000
    await s.receive("mixed-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }, { productId: s.juice.id, qty: 40, costPriceAmd: 300 }]);
    await s.recipe();
    await produce(s.storeId, { lines: [{ productId: s.bread.id, qty: 200 }] });
    await s.sell("s1", s.bread, 200);
    await s.sell("s2", s.juice, 40);
    await addExpense(s.storeId, { kind: "rent", amountAmd: 4000, method: "bank" }, "Owner");
    await saveTaxQuarter(s.storeId, { quarter: NOW, kind: { id: "rent", use: "make" } }, "x");
    const tax = await quarterTax(s.storeId, NOW);
    expect(tax).toMatchObject({ salesAmd: 80_000, baseAmd: 20_000, purchasesAmd: 12_000, expensesAmd: 0, grossAmd: 2000, cutAmd: 1140, taxAmd: 860 });
    // 7 % от 60 000 минус 5 % от 40 000
    expect(tax.make).toMatchObject({ salesAmd: 60_000, purchasesAmd: 36_000, expensesAmd: 4000, grossAmd: 4200, cutAmd: 2000, taxAmd: 2200, atFloor: false });
    expect(tax.totalTaxAmd).toBe(3060);
    await saveTaxQuarter(s.storeId, { quarter: NOW, kind: { id: "rent", use: "trade" }, makeExtraSalesAmd: 40_000, makeExtraCostsAmd: 1000, makeCarriedAmd: 3000 }, "x");
    const other = await quarterTax(s.storeId, NOW);
    expect(other).toMatchObject({ expensesAmd: 4000, taxAmd: 480 });
    expect(other.make).toMatchObject({ baseAmd: 100_000, costsAmd: 40_000, taxAmd: 5000 });
    await expect(saveTaxQuarter(s.storeId, { quarter: NOW, makeCarriedAmd: -1 }, "x")).rejects.toThrow();
  });
});

describe("who may do it", () => {
  it("is closed to cashiers and other shops, and shows costs only to those who may see them", async () => {
    const s = await bakery();
    await s.receive("flour-01", "A-1", [{ productId: s.flour.id, qty: 100, costPriceAmd: 300 }, { productId: s.yeast.id, qty: 3, costPriceAmd: 2000 }]);
    await s.recipe();
    const { branch: second } = await createBranch(s.storeId, { name: "Երկրորդ", address: "Գյումրի" });
    const body = { action: "produce", lines: [{ productId: s.bread.id, qty: 10 }] };
    const cashier = await s.as("cashier");
    expect((await post(cashier, body)).status).toBe(403);
    expect((await GET(new Request("http://x/api/production", { headers: cashier }))).status).toBe(403);
    const here = await s.as("warehouse", s.main.id);
    const there = await s.as("warehouse", second.id);
    // чужой филиал в запросе не помогает: записывается только в свой
    const made = (await (await post(here, { ...body, branchId: second.id })).json()) as { id: string };
    expect([(await s.stock()).BREAD, (await s.stock(second.id)).BREAD]).toEqual([10, 0]);
    expect((await one(new Request("http://x", { headers: there }), at(made.id))).status).toBe(404);
    expect((await DELETE(new Request("http://x", { headers: there }), at(made.id))).status).toBe(404);
    const manager = await s.as("manager");
    const list = (await (await GET(new Request("http://x/api/production", { headers: manager }))).json()) as { recipes: Array<{ unitCostAmd: unknown; lines: Array<{ costPriceAmd: unknown }> }> };
    expect([list.recipes[0]!.unitCostAmd, list.recipes[0]!.lines[0]!.costPriceAmd]).toEqual([null, null]);
    const log = (await (await GET(new Request("http://x/api/production?list=1", { headers: manager }))).json()) as { documents: Array<{ totalAmd: unknown }> };
    expect(log.documents.map((d) => d.totalAmd)).toEqual([null]);
    const alien = await (await bakery()).as("owner");
    expect((await one(new Request("http://x", { headers: alien }), at(made.id))).status).toBe(404);
    expect((await post(alien, body)).status).toBe(404);
    expect(await (await me(new Request("http://x", { headers: manager }))).json()).toMatchObject({ makesOwn: true });
    expect((await DELETE(new Request("http://x", { headers: here }), at(made.id))).status).toBe(200);
    expect((await s.stock()).BREAD).toBe(0);
  });
});

describe("label on the pack", () => {
  const line = (nameRu: string, unit: string, qty: number) => ({ productId: nameRu, nameHy: "", nameRu, unit, qty, stockQty: 0, costPriceAmd: null });

  it("lists what there is more of first, whatever the units are", () => {
    expect(compositionOf([line("Соль", "гр", 1), line("Дрожжи", "գ", 800), line("Яйцо куриное", "հատ", 30), line("Мука пшеничная", "կգ", 50), line("Nutella паста", "կգ", 2), line("Вода", "լ", 30)], "ru")).toBe("мука пшеничная, вода, Nutella паста, дрожжи, соль, яйцо куриное");
    expect([expiryOf("2027-01-31", 2), expiryOf("2027-01-31", 0), expiryOf("2027-01-31", null)]).toEqual(["2027-02-02", "2027-01-31", ""]);
  });

  it("remembers the texts, keeps them when the recipe changes and prints no broken page", async () => {
    const s = await bakery();
    await s.recipe();
    const { id } = (await listRecipes(s.storeId, null))[0]!;
    await saveLabel(s.storeId, id, { composition: "", netto: " 400 գ ", note: "x".repeat(2000), maker: "<b>Հացատուն</b>" });
    await s.recipe(3);
    const row = (await listRecipes(s.storeId, null))[0]!;
    expect(row.label).toEqual({ composition: "", netto: "400 գ", note: "x".repeat(800), maker: "<b>Հացատուն</b>" });
    await expect(saveLabel(s.storeId, "alien", {})).rejects.toThrow("not_found");
    const html = buildPackLabelsHtml(packLabel(row, { ...row.label!, note: "", locale: "hy", madeOn: "2027-01-02", expiresOn: expiryOf("2027-01-02", row.shelfDays), withPrice: true, copies: 3 }), "58x60");
    for (const part of ["BREAD", "400 գ", "02.01.2027", "05.01.2027", "FLOUR, YEAST", "&#60;b&#62;Հացատուն", "300 ֏", "Արտադրող՝", "կոդ 301"]) expect(html).toContain(part);
    expect(html).not.toContain("<b>Հացատուն");
    expect(html.match(/<section>/g)).toHaveLength(3);
    expect((await post(await s.as("cashier"), { action: "label", id, label: {} })).status).toBe(403);
    expect((await post(await s.as("warehouse"), { action: "label", id, label: { netto: 5 } })).status).toBe(200);
    expect((await listRecipes(s.storeId, null))[0]!.label!.netto).toBe("5");
  });
});

describe("stock report", () => {
  it("does not count a canceled transfer twice", async () => {
    const s = await bakery();
    const { branch: second } = await createBranch(s.storeId, { name: "Երկրորդ", address: "Գյումրի" });
    await applyStockBatch(s.storeId, { type: "receive", branchId: s.main.id, lines: [{ productId: s.juice.id, qty: 10 }] });
    const { id } = await transferGoods(s.storeId, { fromBranchId: s.main.id, toBranchId: second.id, lines: [{ productId: s.juice.id, qty: 4 }] });
    await cancelTransfer(s.storeId, id);
    const row = async (branchId: string) => (await stockReport(s.storeId, { from: TODAY, to: TODAY }, branchId)).find((r) => r.nameHy === "JUICE");
    expect(await row(s.main.id)).toMatchObject({ openingQty: 0, receivedQty: 10, movedQty: 0, closingQty: 10 });
    expect((await row(second.id)) ?? { openingQty: 0, movedQty: 0, closingQty: 0 }).toMatchObject({ openingQty: 0, movedQty: 0, closingQty: 0 });
  });
});
