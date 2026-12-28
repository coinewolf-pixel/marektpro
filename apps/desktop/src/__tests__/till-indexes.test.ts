import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];
afterEach(() => {
  while (opened.length) opened.pop()!.close();
});

/** Касса копит чеки годами: каждый частый запрос должен находить строки по индексу, а не перебирать все. */
describe("till database stays fast after years of receipts", () => {
  it("adds the indexes to a till that was installed before them", () => {
    const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-index-")), "till.sqlite");
    opened.push(openDatabase({ dbPath, schemaPath }));
    opened.pop()!.close();
    const raw = new Database(dbPath);
    for (const { name } of raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_receipt%'").all() as Array<{ name: string }>) raw.exec(`DROP INDEX ${name}`);
    raw.close();

    opened.push(openDatabase({ dbPath, schemaPath }));
    const check = new Database(dbPath, { readonly: true });
    const plan = (sql: string) => (check.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((row) => row.detail).join("; ");
    for (const sql of [
      "SELECT * FROM receipt_items WHERE receipt_id = 'x' ORDER BY rpid",
      "SELECT * FROM receipts WHERE shift_id = 'x'",
      "SELECT id FROM receipts ORDER BY created_at DESC LIMIT 100",
      "SELECT id FROM receipts WHERE original_receipt_id = 'x' AND type = 'return'",
      "SELECT * FROM cash_ops WHERE shift_id = 'x'",
    ]) {
      expect(plan(sql), sql).toContain("USING INDEX");
    }
    check.close();
  });
});
