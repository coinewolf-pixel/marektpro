import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudAuthClient } from "../main/cloud-auth";
import { openDatabase, type MarketProDb } from "../main/db";

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
const handlers = new Map<string, Handler>();
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, fn: Handler) => handlers.set(name, fn) },
  shell: { openExternal: vi.fn() },
  BrowserWindow: class {},
}));

const { registerIpc } = await import("../main/ipc");
let db: MarketProDb;
const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) as Promise<any>;
/** Запуск программы: память пустая, база та же. */
const start = () => {
  handlers.clear();
  registerIpc({ db, getHdm: () => ({ logout: vi.fn() }), sync: { syncNow: vi.fn() }, bridge: { poke: vi.fn() } } as never, {} as never);
  return call("session:get");
};
const enter = () => call("session:activate", { loginId: "anna@example.com", password: "x" });

beforeEach(async () => {
  db = openDatabase({
    dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-pin-")), "till.sqlite"),
    schemaPath: path.resolve(__dirname, "../../db/schema.sql"),
  });
  db.saveSettings({ storeId: "s1", terminalId: "t1", apiToken: "key" });
  db.replaceStaff([
    { id: "owner-1", nameHy: "Աննա", nameRu: "Анна", role: "owner", pinHash: null },
    { id: "cashier-1", nameHy: "Գանձապահ", nameRu: "Кассир", role: "cashier", pinHash: null },
  ]);
  db.setUserPin("cashier-1", "1111");
  vi.spyOn(CloudAuthClient.prototype, "activate").mockResolvedValue({ login: { user: { id: "owner-1", name: "Анна", role: "owner" } }, needsChoice: false } as never);
  await start();
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

it("asks to choose a PIN again when the program was closed before one was chosen", async () => {
  expect((await enter()).gate).toBe("set-pin");
  const again = await start();
  expect(again).toMatchObject({ gate: "set-pin", user: { id: "owner-1" } });
  await call("session:setPin", "4321");
  expect((await start()).gate).toBe("pin");
  expect((await call("session:login", "owner-1", "4321")).id).toBe("owner-1");
});

it("does not let anybody else choose the owner's PIN", async () => {
  await enter();
  await call("session:logout");
  expect(await start()).toMatchObject({ gate: "pin", user: null });

  await enter();
  await call("session:login", "cashier-1", "1111");
  expect(await start()).toMatchObject({ gate: "pin", user: null });
});

it("asks for the PIN when the owner has set it on the site meanwhile", async () => {
  await enter();
  db.setUserPin("owner-1", "9999");
  expect(await start()).toMatchObject({ gate: "pin", user: null });
});
