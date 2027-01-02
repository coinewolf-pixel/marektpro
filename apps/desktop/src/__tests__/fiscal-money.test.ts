import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { findByTillCode, isMixedSplit, measure, roundMoney } from "@marketpro/shared";
import { TcpHdmClient, type SaleFormat } from "../devices/hdm-client";
import { executeFiscalReturn, executeFiscalSale, hdmConfigFromSettings, printTestReceipt, returnTestReceipt } from "../main/checkout";
import { openDatabase, type MarketProDb } from "../main/db";
import { recheckPending, resolvePending } from "../main/fiscal";
import { cartTotalAmd, lineTotalAmd } from "../shared/money";
import type { CartLine, CheckoutInput } from "../shared/types";
import { FAKE_CRN, FakeHdm, type FakeHdmOptions } from "./fake-hdm";
import { allowCashierDiscount, seedTillFixture } from "./helpers";

let db: MarketProDb;
let file: string;
let hdm: FakeHdm;
let client: TcpHdmClient;
const paths = { schemaPath: path.resolve(__dirname, "../../db/schema.sql"), classifiersDir: path.resolve(__dirname, "../../../../data/classifiers") };

async function connect(options: FakeHdmOptions = {}, extra: { cashViaPartial?: boolean } = {}) {
  await hdm?.stop().catch(() => undefined);
  client?.dispose();
  hdm = await new FakeHdm(options).start();
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: hdm.port, hdmPassword: "hdm-pass", ...extra });
  client = newClient();
}

function newClient(): TcpHdmClient {
  return new TcpHdmClient({
    ...hdmConfigFromSettings(db.getSettings(), 1500),
    keepAlive: true,
    cashFormat: {
      load: () => (JSON.parse(db.getMeta("cashFormat") || "null") as SaleFormat | null),
      save: (format) => db.setMeta("cashFormat", JSON.stringify(format)),
    },
  });
}

beforeEach(async () => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-money-")), "till.sqlite");
  db = openDatabase({ dbPath: file, ...paths });
  seedTillFixture(db);
  allowCashierDiscount(db);
  db.upsertProduct({ id: "cheese", sku: "CH", nameHy: "Պանիր Լոռի", nameRu: "Сыр Лори", adgCode: "0406", dep: 1, unit: "կգ", salePriceAmd: 3990, costPriceAmd: 2900, stockQty: 50, barcodes: [] });
  await connect();
});

afterEach(async () => {
  client.dispose();
  await hdm.stop();
  db.close();
});

function line(id: string, qty: number, discountPct = 0, price?: number): CartLine {
  const p = db.getProduct(id)!;
  const unitPriceAmd = price ?? p.salePriceAmd;
  return { productId: p.id, sku: p.sku, nameHy: p.nameHy, nameRu: p.nameRu, adgCode: p.adgCode, dep: p.dep, unit: p.unit, qty, unitPriceAmd, discountPct, lineTotalAmd: lineTotalAmd(qty, unitPriceAmd, discountPct) };
}

function sell(items: CartLine[], paymentMethod: CheckoutInput["paymentMethod"] = "cash", cashAmd = 0) {
  const total = cartTotalAmd(items);
  return executeFiscalSale({ db, cashierId: "cashier-1", hdm: client, input: { items, paymentMethod, cashAmd, cardAmd: roundMoney(total - cashAmd), tenderedAmd: 0 } });
}

describe("касса и ՀԴՄ считают одинаково", () => {
  it("помидоры из готового списка на 812 драмов: в чеке их код ԱՏԳ, вес до грамма и та же сумма", async () => {
    const [tomato] = db.addReadyGoods([{ name: "Помидоры", priceAmd: 250, unit: "կգ" }]);
    const picked = findByTillCode(tomato!.tillCode!, db.listProducts());
    expect(picked.map((p) => p.id)).toEqual([tomato!.id]);
    const { qty, amountAmd } = measure({ amount: "812" }, tomato!.salePriceAmd)!;
    const { receipt } = await sell([line(tomato!.id, qty)], "cash", amountAmd);
    expect(receipt.totalAmd).toBe(812);
    expect(hdm.requests.filter((r) => r.op === HDM_OP.SALE_RECEIPT).at(-1)!.body).toMatchObject({ mode: 2, items: [{ adgCode: "0702", productName: "Լոլիկ", unit: "կգ", qty: 3.248, price: 250, dep: tomato!.dep }] });
  });

  it("печатает весовой товар и скидку с точностью до сотых", async () => {
    // раньше 0.335 × 3990 = 1336.65 округлялось до 1337: картой ՀԴՄ отказывал кодом 167
    const card = await sell([line("cheese", 0.335)], "card");
    expect(card.receipt.totalAmd).toBe(1336.65);
    expect(hdm.sales[0]).toMatchObject({ total: 1336.65, card: 1336.65, cash: 0 });
    // 0.101 × 3990 = 402.99, скидка 10 % = 362.69; вниз тоже нельзя: код 152
    const cash = await sell([line("cheese", 0.101, 10)]);
    expect(cash.receipt.totalAmd).toBe(362.69);
    expect(hdm.sales[1]).toMatchObject({ total: 362.69, cash: 362.69 });
    expect(db.shiftTotals(db.getOpenShift()!.id)).toMatchObject({ salesAmd: 1699.34, cashSalesAmd: 362.69, cardSalesAmd: 1336.65 });
  });

  it("300 случайных чеков: ни одного отказа, итоги совпадают до лумы", async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const stock = { cheese: db.getProduct("cheese")!.stockQty, milk: db.getProduct("milk-1")!.stockQty };
    const sold = { cheese: 0, milk: 0 };
    for (let i = 0; i < 300; i++) {
      const kg = (rnd(2500) + 1) / 1000;
      const pcs = rnd(5) + 1;
      const items = [line("cheese", kg, rnd(3) ? 0 : rnd(60) + 1, 100 + rnd(9000)), line("milk-1", pcs, rnd(4) ? 0 : rnd(30) + 1, 10 + rnd(3000))];
      const total = cartTotalAmd(items);
      const part = Math.floor(total / 2);
      const kind = (["cash", "card", "mixed"] as const)[i % 3]!;
      const method = kind === "mixed" && !isMixedSplit(total, part) ? "cash" : kind;
      const { receipt } = await sell(items, method, method === "mixed" ? part : 0);
      const paper = hdm.sales.at(-1)!;
      expect(paper.total).toBe(receipt.totalAmd);
      expect(paper.cash).toBe(receipt.cashAmd);
      expect(paper.card).toBe(receipt.cardAmd);
      sold.cheese += kg;
      sold.milk += pcs;
    }
    expect(hdm.requests.filter((r) => r.code !== 200)).toEqual([]);
    const totals = db.shiftTotals(db.getOpenShift()!.id);
    const paper = (key: "total" | "cash" | "card") => roundMoney(hdm.sales.reduce((sum, r) => sum + r[key], 0));
    expect(totals).toMatchObject({ salesCount: 300, salesAmd: paper("total"), cashSalesAmd: paper("cash"), cardSalesAmd: paper("card") });
    expect(db.getProduct("cheese")!.stockQty).toBeCloseTo(stock.cheese - sold.cheese, 6);
    expect(db.getProduct("milk-1")!.stockQty).toBe(stock.milk - sold.milk);
  });

  it("длинное название укорачивает до 50 знаков, а в журнале оставляет целым", async () => {
    const nameHy = "Շոկոլադե կոնֆետներ կաթնային լցոնով, տոնական տուփ, 450 գրամ, Երևան";
    db.upsertProduct({ ...db.getProduct("milk-1")!, nameHy });
    const { receipt } = await sell([line("milk-1", 1)]);
    const printed = hdm.sales[0]!.items[0]!.name;
    expect(printed.length).toBeLessThanOrEqual(50);
    expect(nameHy.startsWith(printed)).toBe(true);
    expect(receipt.items[0]!.productName).toBe(nameHy);
  });

  it("берёт исправленный код ԱՏԳ из карточки, хотя чек был отложен раньше", async () => {
    const held = line("milk-1", 1);
    db.upsertProduct({ ...db.getProduct("milk-1")!, adgCode: "0402", dep: 2 });
    await sell([held]);
    expect(hdm.requests.at(-1)!.body.items[0]).toMatchObject({ adgCode: "0402", dep: 2 });
  });
});

describe("наличные", () => {
  it("всегда уходят как наличные, даже если разрешена частичная оплата", async () => {
    await connect({}, { cashViaPartial: true });
    const { fiscal } = await sell([line("milk-1", 1)]);
    expect(hdm.sales[0]).toMatchObject({ cash: 520, partial: 0 });
    expect(fiscal).toMatchObject({ rseq: 101 });
  });

  it("частичная оплата только после отказов, а найденный вид помнится после перезапуска", async () => {
    await connect({ rejectCash: true }, { cashViaPartial: true });
    await sell([line("milk-1", 1)]);
    expect(hdm.sales[0]).toMatchObject({ cash: 0, partial: 520 });
    expect(hdm.requests.filter((r) => r.code === 188).length).toBeGreaterThan(5);
    client.dispose();
    client = newClient();
    const before = hdm.requests.length;
    await sell([line("milk-1", 1)]);
    expect(hdm.requests.slice(before).filter((r) => r.op === HDM_OP.SALE_RECEIPT)).toHaveLength(1);
  });

  it("без разрешения владельца отказ 188 остаётся отказом, склад не меняется", async () => {
    await connect({ rejectCash: true });
    await expect(sell([line("milk-1", 1)])).rejects.toThrow(/188/);
    expect(db.listReceipts()).toHaveLength(0);
    expect(db.listPendingFiscal(true)).toHaveLength(0);
    expect(db.getProduct("milk-1")!.stockQty).toBe(48);
  });
});

describe("связь оборвалась во время печати", () => {
  it("чек вышел: касса спрашивает ՀԴՄ и записывает продажу один раз", async () => {
    await sell([line("milk-1", 1)]);
    hdm.dropAfterPrint = true;
    const { receipt } = await sell([line("milk-1", 2)]);
    expect(receipt).toMatchObject({ totalAmd: 1040, hdmRseq: 102, hdmCrn: FAKE_CRN });
    expect(hdm.sales).toHaveLength(2);
    expect(db.getProduct("milk-1")!.stockQty).toBe(45);
    expect(db.listPendingFiscal(true)).toHaveLength(0);
  });

  it("чек не вышел: касса это знает и разрешает повторить", async () => {
    await sell([line("milk-1", 1)]);
    hdm.dropBeforePrint = true;
    await expect(sell([line("milk-1", 2)])).rejects.toThrow("HDM_NOT_PRINTED");
    expect(db.listPendingFiscal(true)).toHaveLength(0);
    expect(db.getProduct("milk-1")!.stockQty).toBe(47);
    await sell([line("milk-1", 2)]);
    expect(hdm.sales).toHaveLength(2);
  });

  it("про карту сами не решаем: деньги могли списаться позже", async () => {
    await sell([line("milk-1", 1)]);
    hdm.dropBeforePrint = true;
    await expect(sell([line("milk-1", 2)], "card")).rejects.toThrow("HDM_UNCONFIRMED");
    expect(db.listPendingFiscal()).toHaveLength(1);
  });

  it("первый чек на аппарате: решает кассир по бумаге, и возврат потом работает", async () => {
    hdm.dropAfterPrint = true;
    await expect(sell([line("milk-1", 2)])).rejects.toThrow("HDM_UNCONFIRMED");
    const [job] = db.listPendingFiscal();
    expect(job).toMatchObject({ kind: "sale", totalAmd: 1040 });
    expect(db.getProduct("milk-1")!.stockQty).toBe(48);
    db.saveSettings({ hdmCrn: FAKE_CRN });
    const receipt = resolvePending(db, job!.id, 101)!;
    expect(db.getProduct("milk-1")!.stockQty).toBe(46);
    await executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 2 }] } });
    expect(db.getProduct("milk-1")!.stockQty).toBe(48);
    expect(db.shiftTotals(db.getOpenShift()!.id).expectedCashAmd).toBe(20000);
  });

  it("ответ «чека нет» ничего не списывает", async () => {
    hdm.dropBeforePrint = true;
    await expect(sell([line("milk-1", 2)])).rejects.toThrow("HDM_UNCONFIRMED");
    resolvePending(db, db.listPendingFiscal()[0]!.id, null);
    expect(db.listPendingFiscal(true)).toHaveLength(0);
    expect(db.listReceipts()).toHaveLength(0);
  });

  it("компьютер выключился во время печати: после запуска продажа находится сама", async () => {
    await sell([line("milk-1", 1)]);
    const items = [line("milk-1", 3)];
    db.beginFiscal({ kind: "sale", payload: { items, cashAmd: 1560, cardAmd: 0, useExtPOS: false, cashierId: "cashier-1" } }, 1560);
    await client.printSale({ paidAmount: 1560, paidAmountCard: 0, items: [{ dep: 1, qty: 3, price: 520, productCode: "M", productName: "Կաթ", adgCode: "0401", unit: "հատ" }] });
    db.close();
    db = openDatabase({ dbPath: file, ...paths });
    expect(db.listPendingFiscal()).toHaveLength(1);
    const { left, printed } = await recheckPending(db, client);
    expect(left).toEqual([]);
    expect(printed).toHaveLength(1);
    expect(db.getProduct("milk-1")!.stockQty).toBe(44);
  });
});

describe("возврат", () => {
  it("целый чек возвращает по номеру, часть чека — строками, сотые не теряются", async () => {
    const whole = (await sell([line("cheese", 0.335), line("milk-1", 1)], "mixed", 500)).receipt;
    await executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: whole.id, items: [{ rpid: 0, quantity: 0.335 }, { rpid: 1, quantity: 1 }] } });
    expect(hdm.requests.at(-1)!.body).not.toHaveProperty("returnItemList");
    const parts = (await sell([line("cheese", 1.001, 7)])).receipt;
    for (const quantity of [0.333, 0.333, 0.335]) await executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: parts.id, items: [{ rpid: 0, quantity }] } });
    const back = db.listReceipts().filter((r) => r.originalReceiptId === parts.id);
    expect(roundMoney(back.reduce((sum, r) => sum + r.totalAmd, 0))).toBe(parts.totalAmd);
    expect(db.shiftTotals(db.getOpenShift()!.id)).toMatchObject({ expectedCashAmd: 20000 });
    expect(db.getProduct("cheese")!.stockQty).toBeCloseTo(50, 6);
  });

  it("при закрытой смене не печатает: напечатанный возврат некуда было бы записать", async () => {
    const { receipt } = await sell([line("milk-1", 1)]);
    db.closeShift(0, "Z");
    const before = hdm.receipts.length;
    await expect(executeFiscalReturn({ db, hdm: client, input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 1 }] } })).rejects.toThrow("SHIFT_CLOSED");
    expect(hdm.receipts).toHaveLength(before);
  });
});

it("проверочный чек на 10 ֏ и его возврат оставляют в ՀԴՄ ноль", async () => {
  const receipt = await printTestReceipt(db, client);
  expect(hdm.sales[0]).toMatchObject({ total: 10, cash: 10 });
  await returnTestReceipt(db, client, receipt);
  expect(hdm.receipts.at(-1)).toMatchObject({ type: "return", total: 10 });
  expect(db.listReceipts()).toHaveLength(0);
});

it("журнал ошибок: повтор считается, в кабинет уходит один раз, суммы и причина видны", async () => {
  const before = db.listPendingOutbox(500).length;
  for (let i = 0; i < 3; i++) db.logProblem({ area: "sale", message: "ՀԴՄ response code 145", userName: "Անի", amountAmd: 520 });
  db.logProblem({ area: "report", message: "ՀԴՄ TCP timeout" });
  expect(db.listProblems()).toMatchObject([{ area: "report", times: 1 }, { area: "sale", times: 3, amountAmd: 520, userName: "Անի" }]);
  const sent = db.listPendingOutbox(500).slice(before);
  expect(sent.map((e) => e.event_type)).toEqual(["TILL_PROBLEM", "TILL_PROBLEM"]);
});

it("заканчивающийся товар: минимум из карточки, скорость продаж, а правка карточки минимум не стирает", async () => {
  db.upsertProduct({ ...db.getProduct("bread-1")!, minStockQty: 60 });
  expect(db.stockAlerts()).toEqual([{ productId: "bread-1", level: "low", daysLeft: null }]);
  for (let i = 0; i < 3; i++) await sell([line("milk-1", 9)]);
  expect(db.stockAlerts()[0]).toEqual({ productId: "milk-1", level: "low", daysLeft: 1 });
  const { minStockQty: _min, ...card } = db.getProduct("bread-1")!;
  db.upsertProduct({ ...card, salePriceAmd: 260 });
  expect(db.getProduct("bread-1")!.minStockQty).toBe(60);
  db.applyCatalogPull([{ id: "bread-1", minStockQty: 10 }]);
  expect(db.getProduct("bread-1")!.minStockQty).toBe(10);
});

it("приход по накладной: цена до сотых, журнал, поставщик в подсказке, событие для кабинета", () => {
  const before = db.getProduct("milk-1")!.stockQty;
  const input = {
    batchId: "invoice-1",
    lines: [{ productId: "milk-1", qty: 6, costPriceAmd: 383.335 }, { productId: "bread-1", qty: 2 }],
    delivery: { supplier: " Կաթ  ՍՊԸ ", number: "Ա-15", date: "2026-12-27" },
  };
  db.receiveStock(input);
  expect(() => db.receiveStock(input)).toThrow("already_received");
  expect(db.getProduct("milk-1")).toMatchObject({ stockQty: before + 6, costPriceAmd: 383.34 });
  const bread = db.getProduct("bread-1")!.costPriceAmd ?? 0;
  expect(db.listDeliveries()).toHaveLength(1);
  expect(db.listDeliveries()[0]).toMatchObject({ supplier: "Կաթ ՍՊԸ", number: "Ա-15", invoiceDate: "2026-12-27", totalAmd: Math.round((6 * 383.34 + 2 * bread) * 100) / 100 });
  db.rememberSuppliers(["Հաց ՍՊԸ", "Կաթ ՍՊԸ", ""]);
  expect(db.listSuppliers()).toEqual(["Կաթ ՍՊԸ", "Հաց ՍՊԸ"]);
  const event = db.listPendingOutbox(50).find((e) => e.event_type === "STOCK_MOVED")!;
  expect((JSON.parse(event.payload_json) as { delivery: unknown }).delivery).toEqual({ supplier: "Կաթ ՍՊԸ", number: "Ա-15", date: "2026-12-27" });
});
