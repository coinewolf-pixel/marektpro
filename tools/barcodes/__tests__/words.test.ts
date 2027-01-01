import { expect, it } from "vitest";
import { keepCommonWords } from "../words.ts";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

it("обычным считает частое слово, которое редко бывает маркой", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE draft (gtin INTEGER PRIMARY KEY, name TEXT, brand INTEGER); INSERT INTO brand VALUES (1, 'Талисман')");
  const add = db.prepare("INSERT INTO draft VALUES (?, ?, ?)");
  for (let i = 0; i < 12; i += 1) add.run(i + 1, `Печенье Талисман ${i}`, i < 7 ? 1 : null);
  add.run(99, "Печенье редкостное", null);
  expect(keepCommonWords(db)).toBe(1);
  expect(db.prepare("SELECT root FROM common_word").all()).toEqual([{ root: "печень" }]);
});
