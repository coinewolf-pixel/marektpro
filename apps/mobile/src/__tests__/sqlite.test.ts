import Better from "better-sqlite3";
import { beforeEach, expect, it, vi } from "vitest";

/** Мост телефона поверх настоящей SQLite: проверяем саму замену better-sqlite3, а не выдумку. */
const db = new Better(":memory:");
const calls = { sql: 0, batch: 0 };
function run(sql: string, params: unknown[]): Record<string, unknown> {
  try {
    const statement = db.prepare(sql);
    const bind = /\?\d/.test(sql) ? [Object.fromEntries(params.map((value, i) => [i + 1, value]))] : params;
    if (!statement.reader) return { n: statement.run(...bind).changes, id: 0 };
    return { r: statement.raw().all(...bind), c: statement.columns().map((column) => column.name) };
  } catch (error) {
    return { e: (error as Error).message };
  }
}
vi.stubGlobal("window", {
  MpNative: {
    sql: (sql: string, params: string) => (calls.sql++, JSON.stringify(run(sql, JSON.parse(params) as unknown[]))),
    batch: (work: string) => {
      calls.batch++;
      for (const [sql, rows] of JSON.parse(work) as Array<[string, unknown[][]]>) {
        for (const params of rows) {
          const answer = run(sql, params);
          if (answer.e) return JSON.stringify(answer);
        }
      }
      return "{}";
    },
  },
});
const { default: Database, numbered, splitStatements } = await import("../shims/sqlite");

beforeEach(() => {
  db.exec("DROP TABLE IF EXISTS t; CREATE TABLE t (id TEXT PRIMARY KEY, qty REAL, note TEXT)");
  Object.assign(calls, { sql: 0, batch: 0 });
});

it("names parameters by number and leaves strings and comments alone", () => {
  expect(numbered("SELECT '@a' AS x, @b, @c -- @d\n WHERE k = @b")).toEqual({ sql: "SELECT '@a' AS x, ?1, ?2 -- @d\n WHERE k = ?1", names: ["b", "c"] });
  expect(splitStatements("CREATE TABLE a (x TEXT DEFAULT ';'); -- тут; точка\n/* и; тут */ INSERT INTO a VALUES (1 - 2);\n")).toEqual([
    "CREATE TABLE a (x TEXT DEFAULT ';')",
    "INSERT INTO a VALUES (1 - 2)",
  ]);
});

it("behaves like better-sqlite3 for the till", () => {
  const phone = new Database();
  const insert = phone.prepare("INSERT INTO t (id, qty, note) VALUES (@id, @qty, @note)");
  expect(insert.run({ id: "a", qty: 1.5, note: null }).changes).toBe(1);
  expect(() => insert.run({ id: "b", qty: 1 })).toThrow("note");
  expect(() => insert.run({ id: "b", qty: 1, note: undefined })).toThrow("bind");
  expect(() => insert.run({ id: "a", qty: 1, note: "" })).toThrow("UNIQUE");
  expect(phone.prepare("SELECT * FROM t WHERE id = ?").get("a")).toEqual({ id: "a", qty: 1.5, note: null });
  expect(phone.prepare("SELECT * FROM t WHERE id = ?").get("нет")).toBeUndefined();
});

it("writes a catalog in batches, reads its own writes, and rolls back as a whole", () => {
  const phone = new Database();
  const insert = phone.prepare("INSERT INTO t (id, qty) VALUES (?, ?)");
  const count = () => (phone.prepare("SELECT COUNT(*) AS c FROM t").get() as { c: number }).c;
  phone.transaction(() => {
    for (let i = 0; i < 2500; i++) insert.run(`r${i}`, i);
    expect(count()).toBe(2500);
  })();
  expect(calls.batch).toBe(3);

  const broken = phone.transaction(() => {
    insert.run("new", 1);
    insert.run("r1", 1);
  });
  expect(broken).toThrow("UNIQUE");
  expect(count()).toBe(2500);
  expect(db.inTransaction).toBe(false);

  // вложенная операция не удалась, внешняя продолжается
  phone.transaction(() => {
    insert.run("outer", 1);
    expect(broken).toThrow("UNIQUE");
    insert.run("after", 1);
  })();
  expect(count()).toBe(2502);
  expect(() => phone.transaction(() => insert.run("z", 1).changes)()).toThrow("not available");
});
