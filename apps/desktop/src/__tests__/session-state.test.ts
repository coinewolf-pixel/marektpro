import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";
import { hashPin, verifyPin } from "../main/pin";
import { canOpenHardware, resolveDesktopGate, visiblePosTabs } from "../shared/session-state";
import { seedTillFixture } from "./helpers";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-session-"));
  const db = openDatabase({ dbPath: path.join(dir, "till.sqlite"), schemaPath });
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

describe("Desktop auth and session state", () => {
  it("starts unbound on a fresh database and unlocks offline with a synced PIN", () => {
    const db = tempDb();
    expect(resolveDesktopGate({ bound: db.isBound(), user: null, users: db.listUsers(), settings: db.getSettings() })).toBe(
      "activate"
    );
    seedTillFixture(db);
    expect(db.isBound()).toBe(true);
    expect(resolveDesktopGate({ bound: true, user: null, users: db.listUsers(), settings: db.getSettings() })).toBe("pin");
    const cashier = db.authenticate("cashier-1", "1111");
    expect(cashier?.role).toBe("cashier");
    const owner = db.authenticate("owner-1", "3333");
    expect(owner?.role).toBe("owner");
    expect(resolveDesktopGate({ bound: true, user: owner, users: db.listUsers(), settings: db.getSettings() })).toBe("pos");
  });

  it("preserves owner and manager roles so hardware settings stay available", () => {
    expect(canOpenHardware("owner")).toBe(true);
    expect(canOpenHardware("manager")).toBe(true);
    expect(canOpenHardware("cashier")).toBe(false);
    expect(visiblePosTabs("owner")).toContain("hardware");
    expect(visiblePosTabs("manager")).toContain("hardware");
    expect(visiblePosTabs("manager")).toContain("products");
    expect(visiblePosTabs("cashier")).toEqual(["pos"]);
    expect(visiblePosTabs("warehouse")).toEqual(["products"]);
    expect(visiblePosTabs("owner")).toEqual(["pos", "receipts", "shift", "products", "problems", "hardware"]);
  });

  it("hashes cashier PINs and unbinds the local account cleanly", () => {
    const hashed = hashPin("4455");
    expect(verifyPin("4455", hashed)).toBe(true);
    expect(verifyPin("0000", hashed)).toBe(false);
    const db = tempDb();
    seedTillFixture(db);
    db.unbindAccount();
    expect(db.isBound()).toBe(false);
    expect(db.listUsers()).toHaveLength(0);
    expect(db.listProducts()).toHaveLength(0);
  });
});
