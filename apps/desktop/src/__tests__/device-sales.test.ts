import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HDM_OP, parseDeviceReceipt, storedRefusal } from "@marketpro/hdm-protocol";
import { executeFiscalSale, printTestReceipt } from "../main/checkout";
import { openDatabase, type MarketProDb } from "../main/db";
import { DeviceSales, DeviceSalesLive, deviceSalesStart } from "../main/device-sales";
import { TcpHdmClient } from "../devices/hdm-client";
import type { CartLine, DeviceSaleNews } from "../shared/types";
import { FakeHdm, type FakeHdmOptions } from "./fake-hdm";
import { seedTillFixture } from "./helpers";

const opened: MarketProDb[] = [];
const devices: FakeHdm[] = [];
afterEach(async () => {
  while (opened.length) opened.pop()?.close();
  while (devices.length) await devices.pop()?.stop();
});

async function till(options?: FakeHdmOptions) {
  const db = openDatabase({
    dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-device-")), "till.sqlite"),
    schemaPath: path.resolve(__dirname, "../../db/schema.sql"),
    classifiersDir: path.resolve(__dirname, "../../../../data/classifiers"),
  });
  opened.push(db);
  seedTillFixture(db);
  const device = await new FakeHdm(options).start();
  devices.push(device);
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: device.port, hdmPassword: "hdm-pass", hdmCashier: 3, hdmPin: "3" });
  const hdm = new TcpHdmClient({ host: "127.0.0.1", port: device.port, password: "hdm-pass", cashierId: 3, cashierPin: "3", terminalConfig: { useExtPOS: false }, timeoutMs: 2_000, keepAlive: true });
  const line: CartLine = { productId: "milk-1", sku: "MILK-1L", nameHy: "Կաթ 1լ", nameRu: "Молоко 1л", adgCode: "0401", dep: 1, unit: "հատ", qty: 1, unitPriceAmd: 520, discountPct: 0, lineTotalAmd: 520 };
  const sell = () => executeFiscalSale({ db, cashierId: "cashier-1", hdm, input: { items: [line], paymentMethod: "cash", cashAmd: 0, cardAmd: 0, tenderedAmd: 0 } });
  const stock = (id: string) => db.getProduct(id)!.stockQty;
  return { db, device, hdm, sell, stock, sales: new DeviceSales(db) };
}

const MILK = { name: "Կաթ 1լ", code: "4850001000016", adg: "0401", qty: 2, price: 520, total: 1040 };
const BREAD = { name: "ՀԱՑ", code: "007", adg: "1905", qty: 1, price: 250, total: 250 };
const COLA = { name: "Cola 0.5", code: "5449000000996", adg: "2202", qty: 3, price: 400, total: 1200, dep: 2, unit: "шт" };

describe("чеки, пробитые прямо на ՀԴՄ", () => {
  it("становятся продажами: склад, смена и деньги сходятся с аппаратом", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 1290, card: 290, items: [MILK, BREAD] });
    const last = t.device.punch({ total: 520, items: [{ ...MILK, qty: 1, total: 520 }], time: 1_798_000_000_000 });

    const page = await t.sales.read(t.hdm);
    expect(page).toMatchObject({ from: 102, upTo: last, more: false });
    expect(page.rows.map((r) => [r.rseq, r.state, r.totalAmd])).toEqual([[102, "ready", 1290], [103, "ready", 520]]);
    // пока владелец не нажал «Добавить», ничего не меняется
    expect(t.stock("milk-1")).toBe(47);

    expect(t.sales.add("owner-1")).toEqual({ added: 2, products: 0, left: [] });
    expect(t.stock("milk-1")).toBe(44);
    expect(t.stock("bread-1")).toBe(59);
    expect(t.db.receiptByRseq("31008940", 102)).toMatchObject({ hdmRseq: 102, totalAmd: 1290, cashAmd: 1000, cardAmd: 290 });
    expect(t.db.receiptByRseq("31008940", 103)).toMatchObject({ totalAmd: 520, createdAt: new Date(1_798_000_000_000).toISOString() });
    // только чтение: на аппарате ничего не напечатано
    expect(t.device.requests.filter((r) => r.op === HDM_OP.SALE_RECEIPT)).toHaveLength(1);
  });

  it("второй раз не добавляются, а свои чеки программа не спрашивает", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 1040, items: [MILK] });
    await t.sell();
    // после своего чека последним номером стал 103, но 102-й программа ещё не видела
    const page = await t.sales.read(t.hdm, 101);
    expect(page.rows.map((r) => r.rseq)).toEqual([102]);
    expect(t.sales.add("owner-1").added).toBe(1);
    expect(t.stock("milk-1")).toBe(48 - 1 - 2 - 1);
    expect(deviceSalesStart(t.db)).toBe(104);
    expect((await t.sales.read(t.hdm, 101)).rows).toEqual([]);
    expect(t.db.lastFiscal()).toMatchObject({ rseq: 103 });
    expect(() => t.sales.add("owner-1")).not.toThrow();
    expect(t.db.listReceipts()).toHaveLength(3);
  });

  it("пропущенный между своими чеками номер находится и без подсказки", async () => {
    const t = await till();
    await t.sell();
    await t.sales.read(t.hdm);
    t.device.punch({ total: 1040, items: [MILK] });
    await t.sell();
    expect((await t.sales.read(t.hdm)).rows.map((r) => r.rseq)).toEqual([102]);
  });

  it("новый товар появляется из чека один раз, со штрихкодом, кодом и ценой", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 2400, items: [COLA, COLA] });
    t.device.punch({ total: 400, items: [{ ...COLA, qty: 1, total: 400 }] });
    const page = await t.sales.read(t.hdm);
    expect(page.rows[0]!.lines[0]).toMatchObject({ name: "Cola 0.5", known: false });
    expect(t.sales.add("owner-1")).toEqual({ added: 2, products: 1, left: [] });
    expect(t.db.findProductByBarcode("5449000000996")).toMatchObject({ nameHy: "Cola 0.5", adgCode: "2202", dep: 2, salePriceAmd: 400, stockQty: -7 });
  });

  it("код «001» из аппарата не принимается за артикул магазина", async () => {
    const t = await till();
    await t.sell();
    t.db.upsertProduct({ ...t.db.getProduct("bread-1")!, sku: "001" });
    t.device.punch({ total: 300, items: [{ name: "Լուցկի", code: "001", adg: "3605", qty: 1, total: 300 }] });
    await t.sales.read(t.hdm);
    expect(t.sales.add("owner-1")).toMatchObject({ added: 1, products: 1 });
    expect(t.stock("bread-1")).toBe(60);
    expect(t.db.listProducts().find((p) => p.nameHy === "Լուցկի")).toMatchObject({ sku: "Լուցկի", stockQty: -1 });
  });

  it("сумма берётся с чека до сотых, даже со скидкой и дробным весом", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 333.33, items: [{ ...BREAD, qty: 1.347, price: 250, total: 333.33 }] });
    await t.sales.read(t.hdm);
    t.sales.add("owner-1");
    const receipt = t.db.receiptByRseq("31008940", 102)!;
    expect(receipt).toMatchObject({ totalAmd: 333.33, cashAmd: 333.33 });
    expect(receipt.items[0]).toMatchObject({ qty: 1.347, lineTotalAmd: 333.33, discountAmd: 3.42 });
  });

  it("возврат, сделанный на аппарате, возвращает товар на склад", async () => {
    const t = await till();
    await t.sell();
    const sale = t.device.punch({ total: 1040, items: [MILK] });
    t.device.punch({ type: "return", total: 520, returnOf: sale, items: [{ ...MILK, qty: 1, total: 520 }] });
    const page = await t.sales.read(t.hdm);
    expect(page.rows.map((r) => r.state)).toEqual(["ready", "ready"]);
    expect(t.sales.add("owner-1")).toMatchObject({ added: 2, left: [] });
    expect(t.stock("milk-1")).toBe(48 - 1 - 2 + 1);
  });

  it("чеки без товаров, предоплату и товар без кода называет владельцу, а не угадывает", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 700 });
    t.device.punch({ total: 900, saleType: "3" });
    t.device.punch({ total: 100, items: [{ name: "Без кода", qty: 1, total: 100 }] });
    t.device.punch({ type: "return", total: 50, returnOf: 7 });
    t.device.punch({ total: 520, items: [{ ...MILK, qty: 1, total: 520 }] });
    const page = await t.sales.read(t.hdm);
    expect(page.rows.map((r) => r.state)).toEqual(["simple", "prepayment", "noCode", "returnUnknown", "ready"]);
    expect(t.sales.add("owner-1")).toEqual({ added: 1, products: 0, left: [102, 103, 104, 105] });
    expect(t.db.listProblems().filter((p) => p.message.startsWith("DEVICE_RECEIPT"))).toHaveLength(4);
  });

  it("проверочный чек программы продажей не считается", async () => {
    const t = await till();
    await t.sell();
    await t.sales.read(t.hdm);
    await printTestReceipt(t.db, t.hdm);
    expect((await t.sales.read(t.hdm)).rows).toEqual([]);
    expect(deviceSalesStart(t.db)).toBe(103);
  });

  it("чек, про который касса ещё не знает ответа, не записывается дважды", async () => {
    const t = await till();
    await t.sell();
    t.device.dropAfterPrint = true;
    await t.sell().catch(() => undefined);
    await t.sales.read(t.hdm);
    t.sales.add("owner-1");
    expect(t.db.listReceipts().filter((r) => r.hdmRseq === 102)).toHaveLength(1);
    expect(t.stock("milk-1")).toBe(46);
  });

  it("без смены не добавляет, прочитанное остаётся", async () => {
    const t = await till();
    await t.sell();
    t.device.punch({ total: 1040, items: [MILK] });
    await t.sales.read(t.hdm);
    t.db.closeShift(0, null);
    expect(() => t.sales.add("owner-1")).toThrow("No open shift");
    t.db.openShift("owner-1", 0);
    expect(t.sales.add("owner-1").added).toBe(1);
  });

  it("номер, который аппарат не раскрывает, не останавливает чтение и назван владельцу", async () => {
    const t = await till({ hideReturns: true });
    await t.sell();
    t.device.punch({ type: "return", total: 50, returnOf: 101 });
    t.device.punch({ total: 520, items: [{ ...MILK, qty: 1, total: 520 }] });
    expect((await t.sales.read(t.hdm)).rows.map((r) => [r.rseq, r.state])).toEqual([[102, "returnUnknown"], [103, "ready"]]);
    expect(t.sales.add("owner-1")).toMatchObject({ added: 1, left: [102] });
    expect([174, 157, 182, 158, 121, 102, 155].map(storedRefusal)).toEqual(["absent", "absent", "return", "unreadable", "failure", "failure", "failure"]);
  });

  it("разбирает ответ из руководства: числа строками и числами, время в секундах", () => {
    const receipt = parseDeviceReceipt("1", 5, { time: 1450260000, ta: "3000,50", card: 1000, saleType: 0, totals: [{ gc: "001", gn: "Product1", qty: "1", p: 1000, mu: "տուփ", did: 1, tt: 1000.0 }] });
    expect(receipt).toMatchObject({ kind: "sale", createdAt: "2015-12-16T10:00:00.000Z", totalAmd: 3000.5, cardAmd: 1000, marks: [], returnOf: 0 });
    expect(receipt.lines[0]).toEqual({ rpid: 0, code: "001", name: "Product1", adgCode: "", dep: 1, unit: "տուփ", qty: 1, priceAmd: 1000, totalAmd: 1000 });
    expect(parseDeviceReceipt("1", 6, { ta: 5, totals: null }).lines).toEqual([]);
  });
});

describe("чеки с аппарата сами, без кнопки", () => {
  async function live(options?: FakeHdmOptions) {
    const t = await till(options);
    await t.sell();
    const news: DeviceSaleNews[] = [];
    const worker = new DeviceSalesLive({ db: t.db, getHdm: () => t.hdm, onNews: (n) => news.push(n) });
    worker.answered({ tills: 1, turn: 0, asked: [], known: [] });
    const count = (op: number) => t.device.requests.filter((r) => r.op === op).length;
    return { ...t, news, worker, count };
  }

  it("пробитый на аппарате чек записывается при ближайшей проверке, вперемешку со своими продажами", async () => {
    const t = await live();
    expect(await t.worker.check()).toBeNull();
    t.device.punch({ total: 1040, items: [MILK] });
    expect(await t.worker.check()).toEqual({ added: [{ rseq: 102, totalAmd: 1040 }], left: [] });
    await t.sell();
    t.device.punch({ total: 250, items: [BREAD] });
    await t.sell();
    await t.worker.check();
    await t.worker.check();
    expect(t.news.flatMap((n) => n.added.map((r) => r.rseq))).toEqual([102, 104]);
    expect(t.db.listReceipts().map((r) => r.hdmRseq).sort()).toEqual([101, 102, 103, 104, 105]);
    expect(t.stock("milk-1")).toBe(48 - 1 - 2 - 1 - 1);
    expect(t.db.receiptByRseq("31008940", 102)).toMatchObject({ shiftId: t.db.getOpenShift()!.id });
  });

  it("сто проверок без новых чеков проходят в одной сессии: аппарат не заваливают входами", async () => {
    const t = await live();
    for (let i = 0; i < 100; i++) await t.worker.check();
    expect(t.count(HDM_OP.LOGIN)).toBe(1);
    expect(t.count(HDM_OP.LOOKUP_RETURN)).toBe(100);
    await t.sell();
    expect(t.count(HDM_OP.LOGIN)).toBe(1);
  });

  it("не трогает аппарат, пока выключено, нет смены или чек ещё печатается", async () => {
    const t = await live();
    t.device.punch({ total: 1040, items: [MILK] });
    const asked = () => t.count(HDM_OP.LOOKUP_RETURN);
    t.db.saveSettings({ deviceSalesLive: false });
    await t.worker.check();
    t.db.saveSettings({ deviceSalesLive: true });
    const job = t.db.beginFiscal({ kind: "sale", payload: { cashierId: "cashier-1", items: [], cashAmd: 0, cardAmd: 0, useExtPOS: false } }, 1040);
    await t.worker.check();
    t.db.endFiscal(job.id);
    t.db.closeShift(0, null);
    await t.worker.check();
    expect(asked()).toBe(0);
    t.db.openShift("owner-1", 0);
    expect((await t.worker.check())!.added).toHaveLength(1);
  });

  it("включено само, а строка состояния говорит, синхронизировано ли сейчас", async () => {
    const t = await live();
    expect(t.db.getSettings().deviceSalesLive).toBe(true);
    expect(t.worker.status()).toMatchObject({ state: "waiting", old: null });
    await t.worker.check();
    expect(t.worker.status().state).toBe("ok");
    expect(Date.now() - t.worker.status().checkedAt).toBeLessThan(2_000);
    t.db.closeShift(0, null);
    expect(t.worker.status().state).toBe("noShift");
    t.db.saveSettings({ deviceSalesLive: false });
    expect(t.worker.status().state).toBe("off");
  });

  it("чек, пробитый до открытия смены, сам не записывается: его показывают и ждут кнопки", async () => {
    const t = await live();
    const hour = 3_600;
    const now = Math.floor(Date.now() / 1000);
    t.device.punch({ total: 1040, items: [MILK], time: now - 5 * hour });
    t.device.punch({ total: 250, items: [BREAD], time: now - 4 * hour });
    t.device.punch({ total: 520, items: [{ ...MILK, qty: 1, total: 520 }] });
    expect((await t.worker.check())!.added.map((r) => r.rseq)).toEqual([104]);
    expect(t.worker.status().old).toEqual({ from: 102, to: 103 });
    await t.worker.check();
    expect(t.db.listReceipts()).toHaveLength(2);
    // кнопка начинает с отложенных, после неё напоминание уходит
    expect(deviceSalesStart(t.db)).toBe(102);
    expect((await t.sales.read(t.hdm)).rows.map((r) => r.rseq)).toEqual([102, 103]);
    expect(t.sales.add("owner-1").added).toBe(2);
    await t.worker.check();
    expect(t.worker.status().old).toBeNull();
    expect(deviceSalesStart(t.db)).toBe(105);
  });

  it("выключенный аппарат не задерживает кассу, и стучимся к нему всё реже", async () => {
    const t = await live();
    await t.device.stop();
    const from = Date.now();
    await expect(t.worker.check()).rejects.toThrow();
    expect(Date.now() - from).toBeLessThan(3_500);
    expect(t.worker.status().state).toBe("noAnswer");
    const pauses = [t.worker.pause()];
    for (let i = 0; i < 3; i++) {
      await t.worker.check().catch(() => undefined);
      pauses.push(t.worker.pause());
    }
    expect(pauses).toEqual([30_000, 60_000, 300_000, 300_000]);
  });

  it("когда торговли нет, спрашивает реже, а своя продажа возвращает частые проверки", async () => {
    const t = await live();
    for (let i = 0; i < 26; i++) await t.worker.check();
    expect(t.worker.pause()).toBe(15_000);
    await t.sell();
    await t.worker.check();
    expect(t.worker.pause()).toBe(5_000);
  });

  it("сбой связи не теряет чек: он приходит, когда аппарат снова отвечает", async () => {
    const t = await live();
    t.device.punch({ total: 1040, items: [MILK] });
    t.device.lookupCode = 121;
    await expect(t.worker.check()).rejects.toThrow("121");
    t.device.lookupCode = 0;
    expect((await t.worker.check())!.added).toEqual([{ rseq: 102, totalAmd: 1040 }]);
  });
});

describe("один ՀԴՄ на компьютер и телефон", () => {
  /** Две кассы одной точки, один аппарат и облако, которое помнит номера чеков обеих. */
  async function pair() {
    const device = await new FakeHdm({ oneConnection: true }).start();
    devices.push(device);
    let now = Date.now();
    const cloud = new Set<number>();
    const open = async (turn: number) => {
      const t = await till();
      t.db.saveSettings({ hdmPort: device.port, cloudUrl: "https://cloud.test", apiToken: "token", deviceId: `till-${turn}` });
      let worker!: DeviceSalesLive;
      const hdm = new TcpHdmClient({ host: "127.0.0.1", port: device.port, password: "hdm-pass", cashierId: 3, cashierPin: "3", terminalConfig: { useExtPOS: false }, timeoutMs: 2_000, keepAlive: true, shared: () => worker.shared() });
      worker = new DeviceSalesLive({ db: t.db, getHdm: () => hdm, onNews: () => undefined, now: () => now });
      const line: CartLine = { productId: "milk-1", sku: "MILK-1L", nameHy: "Կաթ 1լ", nameRu: "Молоко 1л", adgCode: "0401", dep: 1, unit: "հատ", qty: 1, unitPriceAmd: 520, discountPct: 0, lineTotalAmd: 520 };
      const sell = () => executeFiscalSale({ db: t.db, cashierId: "cashier-1", hdm, input: { items: [line], paymentMethod: "cash", cashAmd: 0, cardAmd: 0, tenderedAmd: 0 } });
      const rseqs = () => t.db.listReceipts().map((r) => r.hdmRseq!).sort();
      /** Обычная синхронизация: свои чеки ушли, на вопрос пришёл ответ. */
      const sync = () => {
        for (const rseq of rseqs()) cloud.add(rseq);
        const asked = worker.ask().split(":")[1]?.split(",").map(Number) ?? [];
        worker.answered({ tills: 2, turn, asked, known: asked.filter((rseq) => cloud.has(rseq)) });
      };
      return { ...t, hdm, worker, sell, rseqs, sync };
    };
    return { device, pc: await open(0), phone: await open(1), later: (ms: number) => (now += ms) };
  }

  const free = () => new Promise((r) => setTimeout(r, 3_000));

  it("после продажи касса освобождает аппарат, и вторая печатает", async () => {
    const { device, pc, phone } = await pair();
    await pc.sell();
    await phone.sell();
    await pc.sell();
    expect(device.sales).toHaveLength(3);
    expect(device.requests.filter((r) => r.op === HDM_OP.LOGOUT).length).toBeGreaterThanOrEqual(2);
  }, 20_000);

  it("чужой чек не записывается второй раз, а пробитый на аппарате записывает одна касса", async () => {
    const { device, pc, phone, later } = await pair();
    await pc.sell(); // 101
    await phone.sell(); // 102
    device.punch({ total: 1040, items: [MILK] }); // 103
    // сосед ещё держит аппарат: это не поломка, проверим позже
    await expect(pc.worker.check()).rejects.toThrow();
    expect(pc.worker.status().state).toBe("waiting");
    await free();
    expect(await pc.worker.check()).toBeNull();
    expect(pc.worker.ask()).toBe("31008940:102,103");
    phone.sync();
    // ответ пришёл сразу: 102 уже известен, а про 103 сосед мог ещё не успеть сообщить
    pc.sync();
    expect(await pc.worker.check()).toBeNull();
    later(46_000);
    pc.sync();
    expect((await pc.worker.check())!.added.map((r) => r.rseq)).toEqual([103]);
    pc.sync();
    await free();
    await phone.worker.check();
    phone.sync();
    later(200_000);
    phone.sync();
    await phone.worker.check();
    expect(pc.rseqs()).toEqual([101, 103]);
    expect(phone.rseqs()).toEqual([102]);
  }, 20_000);

  it("без ответа облака чек ждёт, а не записывается наугад", async () => {
    const { device, pc, later } = await pair();
    await pc.sell();
    device.punch({ total: 1040, items: [MILK] });
    for (let i = 0; i < 3; i++) {
      expect(await pc.worker.check()).toBeNull();
      later(300_000);
    }
    expect(pc.rseqs()).toEqual([101]);
    expect(pc.worker.pause()).toBe(60_000);
  });

  it("одна касса в точке не ждёт никого", async () => {
    const { device, pc } = await pair();
    await pc.sell();
    pc.worker.answered({ tills: 1, turn: 0, asked: [], known: [] });
    device.punch({ total: 1040, items: [MILK] });
    expect((await pc.worker.check())!.added.map((r) => r.rseq)).toEqual([102]);
    expect(pc.worker.pause()).toBe(5_000);
  });
});
