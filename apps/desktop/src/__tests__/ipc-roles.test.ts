import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";
import { seedTillFixture } from "./helpers";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
const handlers = new Map<string, Handler>();
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, fn: Handler) => handlers.set(name, fn) },
  shell: { openExternal: vi.fn() },
  BrowserWindow: { fromWebContents: () => null },
}));
const cabinet = { openCabinet: vi.fn(async () => undefined), closeCabinet: vi.fn() };
vi.mock("../main/cabinet", () => cabinet);

const { registerIpc } = await import("../main/ipc");
const hdm = { printReport: vi.fn(async () => undefined), cashInOut: vi.fn(async () => undefined), logout: vi.fn(async () => undefined) };
let db: MarketProDb;
const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) as Promise<any>;
const login = (id: string, pin: string) => call("session:login", id, pin);
const refused = async (name: string, ...args: unknown[]) => expect(call(name, ...args), name).rejects.toThrow(/Forbidden/);

beforeEach(() => {
  db = openDatabase({
    dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-ipc-")), "till.sqlite"),
    schemaPath: path.resolve(__dirname, "../../db/schema.sql"),
  });
  seedTillFixture(db);
  const staff = [
    { id: "cashier-1", nameHy: "Գանձապահ", nameRu: "Кассир", role: "cashier" as const, pinHash: null },
    { id: "stock-1", nameHy: "Պահեստ", nameRu: "Склад", role: "warehouse" as const, pinHash: null },
    { id: "owner-1", nameHy: "Սեփականատեր", nameRu: "Владелец", role: "owner" as const, pinHash: null },
  ];
  db.replaceStaff(staff);
  db.setUserPin("stock-1", "2222");
  db.saveSettings({ hdmHost: "192.168.1.50", hdmPort: 1025, hdmPassword: "device-secret", hdmPin: "device-pin", hdmCashier: 3 });
  handlers.clear();
  hdm.printReport.mockClear();
  registerIpc({ db, getHdm: () => hdm, sync: { syncNow: vi.fn() }, bridge: { poke: vi.fn() } } as never, {} as never);
});
afterEach(() => db.close());

describe("roles inside the till program", () => {
  it("lets the cashier sell and open a shift, and nothing else", async () => {
    await login("cashier-1", "1111");
    expect((await call("products:list")).every((p: { costPriceAmd: unknown }) => p.costPriceAmd === null)).toBe(true);
    expect(await call("queues:list")).toBeDefined();
    const shift = await call("shift:get");
    expect(shift.shift).not.toBeNull();
    expect(shift.totals).toBeNull();
    for (const name of ["receipts:list", "shift:xReport", "shift:close", "products:delete", "stock:receive", "settings:save", "hardware:testHdm", "deviceSales:start", "deviceSales:read", "deviceSales:add"]) await refused(name, "x");
    await refused("shift:cash", false, 1000, "out");
    await refused("returns:commit", { originalReceiptId: "x", items: [] });
    expect(hdm.printReport).not.toHaveBeenCalled();
    const { settings } = await call("session:get");
    expect(JSON.stringify([settings, await call("settings:get")])).not.toMatch(/device-secret|device-pin/);
  });

  it("names the person who changed a product, and nobody for what the program did itself", async () => {
    const sent = () => db.sqlite.prepare("SELECT event_type, payload_json FROM outbox_events ORDER BY rowid").all().slice(seen) as Array<{ event_type: string; payload_json: string }>;
    const seen = (db.sqlite.prepare("SELECT COUNT(*) AS c FROM outbox_events").get() as { c: number }).c;
    await login("stock-1", "2222");
    const [product] = await call("products:list");
    await call("products:delete", product.id);
    db.asProgram(() => db.deleteProduct(product.id));
    expect(sent().map((e) => [e.event_type, JSON.parse(e.payload_json).by])).toEqual([["PRODUCT_DELETED", { id: "stock-1", name: "Պահեստ" }], ["PRODUCT_DELETED", undefined]]);
  });

  it("opens the cabinet for everyone but the cashier, and e-Invoicing for the owner only", async () => {
    await expect(call("app:openCabinet")).rejects.toThrow(/Not authenticated/);
    await login("cashier-1", "1111");
    await refused("app:openCabinet", "home");
    await login("stock-1", "2222");
    await call("app:openCabinet", "home");
    await refused("app:openCabinet", "tax");
    db.setUserPin("owner-1", "9999");
    cabinet.closeCabinet.mockClear();
    await login("owner-1", "9999");
    // за кассой другой человек: кабинет прежнего закрывается
    expect(cabinet.closeCabinet).toHaveBeenCalledOnce();
    await call("app:openCabinet", "tax");
    expect(cabinet.openCabinet.mock.calls.map(([input]: any) => [input.userId, input.page])).toEqual([["stock-1", "home"], ["owner-1", "tax"]]);
    await call("session:logout");
    expect(cabinet.closeCabinet).toHaveBeenCalledTimes(2);
  });

  it("lets the cashier keep orders but not give an advance back, and the warehouse neither", async () => {
    await login("cashier-1", "1111");
    const [milk] = await call("products:list");
    const line = { productId: milk.id, nameHy: milk.nameHy, nameRu: milk.nameRu, unit: milk.unit, qty: 2, unitPriceAmd: milk.salePriceAmd, discountPct: 0 };
    const draft = { name: "Անի", phone: "", dueOn: "2027-01-09", dueTime: "", note: "", lines: [line] };
    const order = await call("orders:save", draft);
    expect((await call("orders:get")).list).toMatchObject([{ id: order.id, author: "Գանձապահ" }]);
    await refused("orders:returnAdvance", order.id);
    // скидку сверх нормы кассир не спрячет в заказ, а согласованную старшим может оставить
    db.saveDiscounts({ rules: [], customers: [], cashierMax: 5, newCardPct: 0, version: "1" });
    await expect(call("orders:save", { ...draft, lines: [{ ...line, discountPct: 20 }] })).rejects.toThrow("DISCOUNT_LIMIT");
    await login("owner-1", "3333");
    const agreed = await call("orders:save", { ...draft, lines: [{ ...line, discountPct: 20 }] });
    await login("cashier-1", "1111");
    expect(await call("orders:save", { ...agreed, note: "к 15:00" })).toMatchObject({ note: "к 15:00", lines: [{ discountPct: 20 }] });
    expect((await call("orders:cancel", order.id)).status).toBe("canceled");
    await login("stock-1", "2222");
    for (const name of ["orders:get", "orders:save", "orders:cancel", "orders:advance", "orders:returnAdvance"]) await refused(name, {});
  });

  it("lets the warehouse work with goods only", async () => {
    await login("stock-1", "2222");
    for (const name of ["deviceSales:start", "deviceSales:read", "deviceSales:add"]) await refused(name);
    expect((await call("products:list")).length).toBeGreaterThan(0);
    for (const name of ["checkout:sale", "queues:list", "receipts:list", "shift:get", "shift:open", "settings:save"]) await refused(name, {});
  });

  it("gives the owner everything, with the device data on the settings screen", async () => {
    await login("owner-1", "3333");
    expect((await call("shift:get")).totals).not.toBeNull();
    expect(await call("receipts:list")).toEqual([]);
    expect((await call("settings:get")).hdmPassword).toBe("device-secret");
    await call("shift:xReport");
    expect(hdm.printReport).toHaveBeenLastCalledWith(1, { from: expect.any(Number), to: expect.any(Number) });
    await call("shift:xReport", { from: Date.now() - 86_400_000, to: Date.now() - 3_600_000 });
    await expect(call("shift:xReport", { from: 5, to: 1 })).rejects.toThrow("REPORT_PERIOD");
    await expect(call("shift:close", Number.NaN)).rejects.toThrow("CLOSING_CASH");
    expect(hdm.printReport).toHaveBeenCalledTimes(2);
    await call("shift:close", 20_000);
    expect(hdm.printReport).toHaveBeenLastCalledWith(2, { from: expect.any(Number), to: expect.any(Number) });
    await expect(call("shift:close", 20_000)).rejects.toThrow("No open shift");
    expect(hdm.printReport).toHaveBeenCalledTimes(3);
  });

  it("prints the 10 ֏ test receipt for the owner only", async () => {
    for (const [id, role] of [["cashier-1", "cashier"], ["stock-1", "warehouse"], ["owner-1", "manager"]] as const) {
      db.replaceStaff([{ id, nameHy: "Ա", nameRu: "А", role, pinHash: null }]);
      db.setUserPin(id, "4444");
      await login(id, "4444");
      await refused("hdm:testReceipt");
      await refused("hdm:testReceiptReturn", { rseq: 1, crn: "1" });
    }
  });

  it("keeps the language chosen before signing in and accepts nothing else that way", async () => {
    await call("settings:locale", "ru");
    expect((await call("session:get")).settings.locale).toBe("ru");
    await call("settings:locale", { hdmHost: "1.2.3.4" });
    expect(db.getSettings()).toMatchObject({ locale: "ru", hdmHost: "192.168.1.50" });
  });

  it("follows the owner's changes while the person is at the till", async () => {
    await login("cashier-1", "1111");
    const rest = [{ id: "owner-1", nameHy: "Ս", nameRu: "В", role: "owner" as const, pinHash: null }];
    db.replaceStaff([...rest, { id: "cashier-1", nameHy: "Գ", nameRu: "К", role: "warehouse", pinHash: null }]);
    expect((await call("session:get")).user.role).toBe("warehouse");
    await refused("queues:list");
    db.replaceStaff(rest);
    expect(await call("session:get")).toMatchObject({ user: null, gate: "pin" });
    await expect(call("products:list")).rejects.toThrow("Not authenticated");
  });
});
