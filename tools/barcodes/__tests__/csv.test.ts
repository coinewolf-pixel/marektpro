import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { eachRecord, splitCsv } from "../csv";

it("кавычки, разделитель внутри поля и пустые поля", () => {
  expect(splitCsv('a,"b, ""c""",,d')).toEqual(["a", 'b, "c"', "", "d"]);
  expect(splitCsv("18;Supe;Sok 1\" cev;", ";")).toEqual(["18", "Supe", 'Sok 1" cev', ""]);
  expect(splitCsv('a,"не закрыта')).toBeNull();
});

it("запись на нескольких строках читается целиком, а пропавшая колонка останавливает сборку", async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "csv-")), "a.csv");
  writeFileSync(file, '\ufeffcode,name\n1,"две\nстроки"\n2,просто\n');
  const rows: string[][] = [];
  await eachRecord(file, ["code", "name"], (cell) => rows.push([cell("code"), cell("name")]));
  expect(rows).toEqual([["1", "две\nстроки"], ["2", "просто"]]);
  await expect(eachRecord(file, ["brand"], () => undefined)).rejects.toThrow("нет колонки brand");
});
