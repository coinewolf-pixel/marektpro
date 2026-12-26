import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];

function tempDb(): MarketProDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-device-"));
  const db = openDatabase({ dbPath: path.join(dir, "till.sqlite"), schemaPath });
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length) opened.pop()?.close();
});

describe("Stable desktop deviceId", () => {
  it("generates and persists a unique deviceId in SQLite settings", () => {
    const db = tempDb();
    const first = db.getSettings().deviceId;
    const second = db.getSettings().deviceId;
    expect(first.length).toBeGreaterThan(10);
    expect(second).toBe(first);
    db.saveSettings({ branchId: "MP-BR-TEST", terminalToken: "tok-1" });
    expect(db.getSettings().deviceId).toBe(first);
    expect(db.getSettings().branchId).toBe("MP-BR-TEST");
  });
});
