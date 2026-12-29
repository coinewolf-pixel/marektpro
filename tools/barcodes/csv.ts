import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";

/** Поля одной строки CSV. null, если кавычка не закрыта: запись продолжается на следующей строке файла. */
export function splitCsv(line: string, delimiter = ","): string[] | null {
  const cells: string[] = [];
  let at = 0;
  while (at <= line.length) {
    if (line[at] !== '"') {
      const end = line.indexOf(delimiter, at);
      cells.push(end < 0 ? line.slice(at) : line.slice(at, end));
      if (end < 0) return cells;
      at = end + 1;
      continue;
    }
    let cell = "";
    let from = at + 1;
    for (;;) {
      const quote = line.indexOf('"', from);
      if (quote < 0) return null;
      cell += line.slice(from, quote);
      if (line[quote + 1] !== '"') {
        at = quote + 1;
        break;
      }
      cell += '"';
      from = quote + 2;
    }
    const end = line.indexOf(delimiter, at);
    cells.push(cell + (end < 0 ? line.slice(at) : line.slice(at, end)));
    if (end < 0) return cells;
    at = end + 1;
  }
  return cells;
}

/** Записи CSV с заголовком. Колонка, которой в файле нет, останавливает сборку: молча пустых названий быть не должно. */
export async function eachRecord(file: string, need: string[], handle: (cell: (name: string) => string) => void): Promise<void> {
  const raw = createReadStream(file, { highWaterMark: 1 << 20 });
  const lines = createInterface({ input: file.endsWith(".gz") ? raw.pipe(createGunzip()) : raw, crlfDelay: Infinity });
  let at: Map<string, number> | null = null;
  let open = "";
  for await (const line of lines) {
    const record = open ? `${open}\n${line}` : line;
    const cells = splitCsv(record);
    if (!cells) {
      open = record;
      continue;
    }
    open = "";
    if (!at) {
      at = new Map(cells.map((name, i) => [name.replace(/^\ufeff/, "").trim(), i]));
      for (const name of need) if (!at.has(name)) throw new Error(`${file}: нет колонки ${name}`);
      continue;
    }
    const index = at;
    handle((name) => cells[index.get(name)!] ?? "");
  }
}
