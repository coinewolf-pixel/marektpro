import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { addReadyGoods, deleteProduct, importProducts, ingestSyncEvents, listProducts, pullCatalog, registerStore, upsertProduct } from "../domain";
import { mutateDb, resetFileStoreForTestsAsync } from "../file-store";
import { emptyDatabase } from "../types";

let storeId = "";
beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
  storeId = (await registerStore({ storeName: "Codes", ownerName: "Owner", phone: "077455002", email: "codes@shop.am", password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true })).storeId;
});

const save = (sku: string, adgCode: string, patch: object = {}) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: sku, adgCode, unit: "կգ", salePriceAmd: 500, ...patch } as never);
const fromTill = (key: string, payload: object) =>
  ingestSyncEvents(storeId, [{ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType: "PRODUCT_UPSERTED", payload: { nameHy: key, nameRu: key, dep: 1, unit: "կգ", salePriceAmd: 100, barcodes: [], ...payload }, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null } as never]);
const codes = async () => Object.fromEntries((await listProducts(storeId)).map((p) => [p.sku, p.tillCode ?? null]));

describe("till codes on the server", () => {
  it("gives a code to goods without a barcode and leaves the rest alone", async () => {
    const tomato = await save("tomato", "0702");
    expect(tomato.tillCode).toBe("101");
    await save("cola", "2202", { unit: "հատ", barcodes: ["5449000000996"] });
    await save("cucumber", "0707");
    await save("apple", "0808");
    await save("lavash", "1905", { unit: "հատ" });
    await save("cheese", "0406", { weightPlu: "00007" });
    expect(await codes()).toEqual({ tomato: "101", cola: null, cucumber: "102", apple: "201", lavash: "301", cheese: null });
    // правка цены код не меняет, даже если форма его не прислала
    expect((await save("tomato", "0702", { id: tomato.id, salePriceAmd: 260 })).tillCode).toBe("101");
  });

  it("lets the shop choose its own code and names the product that already has it", async () => {
    const tomato = await save("tomato", "0702", { tillCode: "7" });
    expect(tomato.tillCode).toBe("7");
    await expect(save("cucumber", "0707", { tillCode: "007" })).rejects.toMatchObject({ message: "till_code_taken", status: 409, messageRu: "Код 7 уже у товара «tomato»" });
    await save("cheese", "0406", { weightPlu: "00012" });
    await expect(save("cucumber", "0707", { tillCode: "12" })).rejects.toMatchObject({ message: "till_code_taken" });
    await expect(save("cucumber", "0707", { tillCode: "abc" })).rejects.toMatchObject({ message: "invalid_till_code" });
    // стёртый код у весового товара заменяется свободным: без кода его не найти
    expect((await save("tomato", "0702", { id: tomato.id, tillCode: "" })).tillCode).toBe("101");
  });

  it("frees the code of a deleted product, and a restored one takes the next", async () => {
    const tomato = await save("tomato", "0702");
    await deleteProduct(storeId, tomato.id);
    expect((await save("cucumber", "0707")).tillCode).toBe("101");
    expect((await save("tomato", "0702")).tillCode).toBe("102");
  });

  it("fills in the codes of goods that were there before, for the site and for the till", async () => {
    for (const sku of ["a", "b", "c"]) await save(sku, "0702");
    const forget = () => mutateDb({ store: storeId, products: "all" }, (db) => db.products.forEach((p) => { p.tillCode = null; }));
    await forget();
    expect((await pullCatalog(storeId)).products.map((p) => p.tillCode).sort()).toEqual(["101", "102", "103"]);
    await forget();
    expect(await codes()).toEqual({ a: "101", b: "102", c: "103" });
  });

  it("settles codes given by a till that was offline", async () => {
    const tomato = await save("tomato", "0702");
    // на кассе без связи огурцам достался тот же 101
    await fromTill("cucumber", { id: "p-cucumber", sku: "cucumber", adgCode: "0707", tillCode: "101" });
    expect(await codes()).toEqual({ tomato: "101", cucumber: "102" });
    // старая касса кода не знает, а новая до первой сверки присылает null: код остаётся
    await fromTill("tomato", { id: tomato.id, sku: "tomato", adgCode: "0702" });
    await fromTill("tomato2", { id: tomato.id, sku: "tomato", adgCode: "0702", tillCode: null });
    expect((await codes()).tomato).toBe("101");
    // код сменили на кассе
    await fromTill("tomato3", { id: tomato.id, sku: "tomato", adgCode: "0702", tillCode: "55" });
    expect((await codes()).tomato).toBe("55");
    // касса получает решение сервера при сверке
    expect((await pullCatalog(storeId, new Date(Date.now() - 60_000).toISOString())).products.map((p) => p.tillCode).sort()).toEqual(["102", "55"]);
  });

  it("numbers a whole imported file", async () => {
    const row = (nameHy: string, adgCode: string, barcode?: string) => ({ nameHy, nameRu: nameHy, adgCode, price: 100, barcode, unit: "կգ" });
    const { products } = await importProducts(storeId, [row("Картофель", "0701"), row("Лук", "0703"), row("Рис", "1006", "4850001010101")] as never);
    expect(products.map((p) => p.tillCode ?? null)).toEqual(["101", "102", "701"]);
    // повторная загрузка того же файла коды не сдвигает
    expect((await importProducts(storeId, [row("Лук", "0703")] as never)).products[0]!.tillCode).toBe("102");
  });

  it("two people saving at once never get the same code", async () => {
    await Promise.all(["a", "b", "c", "d", "e"].map((sku) => save(sku, "0702")));
    expect(Object.values(await codes()).sort()).toEqual(["101", "102", "103", "104", "105"]);
  });

  it("adds goods from the ready list with the right code, and never touches what is already there", async () => {
    const own = await save("Огурцы", "0707", { nameHy: "Վարունգ", salePriceAmd: 480 });
    const added = await addReadyGoods(storeId, [
      { name: "Помидоры", priceAmd: 250, unit: "կգ" },
      { name: "Базилик, пучок", priceAmd: 150, unit: "հատ", adgCode: "2402" },
      { name: "Огурцы", priceAmd: 999, unit: "կգ" },
      { name: "Выдуманный", priceAmd: 10, unit: "կգ" },
      { name: "Рис", priceAmd: 0, unit: "կգ" },
    ]);
    expect(added.map((p) => [p.nameHy, p.nameRu, p.adgCode, p.unit, p.salePriceAmd, p.tillCode, p.barcodes])).toEqual([
      ["Լոլիկ", "Помидоры", "0702", "կգ", 250, "102", []],
      ["Ռեհան, կապ", "Базилик, пучок", "1211", "հատ", 150, "103", []],
    ]);
    expect((await listProducts(storeId)).find((p) => p.id === own.id)!.salePriceAmd).toBe(480);
    // второй раз тот же список ничего не меняет, а на кассу товары уходят при сверке
    expect(await addReadyGoods(storeId, [{ name: "Помидоры", priceAmd: 300, unit: "կգ" }])).toEqual([]);
    expect((await pullCatalog(storeId)).products.map((p) => p.nameRu).sort()).toEqual(["Базилик, пучок", "Огурцы", "Помидоры"]);
    // тот же товар, добавленный на кассе без связи, второй карточкой не становится
    await fromTill("ready", { id: "till-tomato", sku: "Լոլիկ", nameHy: "Լոլիկ", nameRu: "Помидоры", adgCode: "0702", tillCode: "101", salePriceAmd: 260 });
    expect((await listProducts(storeId)).filter((p) => p.nameRu === "Помидоры").map((p) => p.salePriceAmd)).toEqual([260]);
  });
});
