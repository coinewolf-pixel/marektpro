import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it } from "vitest";
import { openDatabase, type MarketProDb } from "../main/db";
import { deviceErrorText } from "../renderer/useDeviceAction";

const schemaPath = path.resolve(__dirname, "../../db/schema.sql");
const opened: MarketProDb[] = [];
afterEach(() => { for (const db of opened.splice(0)) db.close(); });
const newPath = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-codes-")), "till.sqlite");
function open(dbPath = newPath()) {
  const db = openDatabase({ dbPath, schemaPath });
  opened.push(db);
  return db;
}
const good = (sku: string, adgCode: string, patch: object = {}) => ({ sku, nameHy: sku, nameRu: sku, adgCode, dep: 1, unit: "կգ", salePriceAmd: 500, barcodes: [] as string[], ...patch });
const sent = (db: MarketProDb) => db.listPendingOutbox(100).filter((e) => e.event_type === "PRODUCT_UPSERTED").map((e) => (JSON.parse(e.payload_json) as { tillCode: string | null }).tillCode);

it("a till without internet numbers goods without a barcode by itself and sends the number", () => {
  const db = open();
  const tomato = db.upsertProduct(good("tomato", "0702"));
  expect(tomato.tillCode).toBe("101");
  expect(db.upsertProduct(good("cucumber", "0707")).tillCode).toBe("102");
  expect(db.upsertProduct(good("apple", "0808")).tillCode).toBe("201");
  // штрихкод есть или товар знают весы: своего кода не нужно
  expect(db.upsertProduct(good("cola", "2202", { unit: "հատ", barcodes: ["5449000000996"] })).tillCode).toBeNull();
  expect(db.upsertProduct(good("cheese", "0406", { weightPlu: "00103" })).tillCode).toBeNull();
  // 103 занят номером на весах
  expect(db.upsertProduct(good("potato", "0701")).tillCode).toBe("104");
  expect(sent(db)).toEqual(["101", "102", "201", null, null, "104"]);
  // правка цены код не трогает, удалённый товар его освобождает
  expect(db.upsertProduct({ ...good("tomato", "0702", { salePriceAmd: 260 }), id: tomato.id }).tillCode).toBe("101");
  db.deleteProduct(tomato.id);
  expect(db.upsertProduct(good("onion", "0703")).tillCode).toBe("101");
});

it("a code typed by hand must be free, and the message names who has it", () => {
  const db = open();
  db.upsertProduct(good("tomato", "0702", { nameHy: "Լոլիկ", nameRu: "Помидоры", tillCode: "007" }));
  const refuse = (tillCode: string) => {
    try {
      db.upsertProduct(good("cucumber", "0707", { tillCode }));
    } catch (error) {
      return (["ru", "hy"] as const).map((locale) => deviceErrorText(locale, `Error invoking remote method 'products:save': Error: ${(error as Error).message}`));
    }
    return null;
  };
  expect(refuse("7")).toEqual(["Код 7 уже у товара «Помидоры».", "7 կոդն արդեն ունի «Լոլիկ» ապրանքը։"]);
  expect(refuse("000")).toEqual(["Код на кассе: от 1 до 5 цифр.", "Դրամարկղի կոդը 1-ից 5 թվանշան է։"]);
  expect(refuse("8")).toBeNull();
});

it("takes the codes of the cabinet, and keeps its own when the cabinet does not know them yet", () => {
  const db = open();
  const tomato = db.upsertProduct(good("tomato", "0702"));
  db.applyCatalogPull([{ ...tomato, tillCode: "150" }]);
  expect(db.getProduct(tomato.id)!.tillCode).toBe("150");
  // сервер старой версии про код молчит
  const { tillCode: _unknown, ...old } = tomato;
  db.applyCatalogPull([old]);
  expect(db.getProduct(tomato.id)!.tillCode).toBe("150");
  // сверка в очередь на отправку ничего не ставит
  expect(sent(db)).toEqual(["101"]);
});

it("a till that was installed earlier gets the new column and asks the cabinet for everything", () => {
  const dbPath = newPath();
  const db = open(dbPath);
  db.upsertProduct(good("tomato", "0702"));
  db.setMeta("catalogCursor", "2026-12-30T10:00:00.000Z");
  opened.splice(0).forEach((d) => d.close());
  const raw = new Database(dbPath);
  raw.exec("ALTER TABLE products DROP COLUMN till_code");
  raw.close();
  const updated = open(dbPath);
  expect(updated.listProducts().map((p) => [p.sku, p.tillCode])).toEqual([["tomato", null]]);
  expect(updated.getMeta("catalogCursor") ?? "").toBe("");
});

it("adds the ready list without internet, in the tax department of the shop", () => {
  const db = open();
  db.upsertProduct(good("Огурцы", "0707", { nameHy: "Վարունգ", dep: 2 }));
  const added = db.addReadyGoods([{ name: "Помидоры", priceAmd: 250, unit: "կգ" }, { name: "Огурцы", priceAmd: 1, unit: "կգ" }, { name: "Хлеб", priceAmd: 200, unit: "հատ" }]);
  expect(added.map((p) => [p.nameRu, p.nameHy, p.adgCode, p.dep, p.unit, p.salePriceAmd, p.tillCode])).toEqual([
    ["Помидоры", "Լոլիկ", "0702", 2, "կգ", 250, "102"],
    ["Хлеб", "Հաց", "1905", 2, "հատ", 200, "301"],
  ]);
  expect(sent(db)).toEqual(["101", "102", "301"]);
  expect(db.addReadyGoods([{ name: "Хлеб", priceAmd: 300, unit: "հատ" }])).toEqual([]);
});
