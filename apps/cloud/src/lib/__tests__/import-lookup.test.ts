import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as importGoods } from "../../app/api/stock/route";
import { recall, remember } from "../barcode-journal";
import { listProducts, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readGoodsFile } from "../import-lookup";
import type { OpenProduct } from "../open-catalog";
import { signSession } from "../session";
import { shared } from "../shared-state";
import { emptyDatabase } from "../types";

const WATER = "4850013000094";
const JUICE = "4860008432199";
const NOBODY = "4850001010104";
const water: OpenProduct = { barcode: WATER, name: "Минеральная вода Джермук 1 л", nameHy: "Հանքային ջուր Ջերմուկ 1 լ", brand: "Ջերմուկ", category: "", atgCode: "", source: "kazakhstan_catalog" };
const file = (text: string) => Buffer.from(`штрихкод;цена;остаток\n${text}\n`);
const read = (text: string, options: Parameters<typeof readGoodsFile>[4], products: Parameters<typeof readGoodsFile>[3] = []) => readGoodsFile("price.csv", file(text), {}, products, options);

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  vi.stubEnv("STORAGE_DIR", mkdtempSync(path.join(os.tmpdir(), "mp-import-")));
  Object.assign(shared("import-asked", () => ({})), { day: "", count: 0 });
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("файл только со штрихкодами и ценами", () => {
  it("названия, фирму и код берёт из каталогов, незнакомые штрихкоды называет отдельно", async () => {
    const look = vi.fn(async (barcode: string) => remember(barcode, barcode === WATER ? water : null));
    const { rows, errors, searching, unknown, later } = await read(`${WATER};450;24\n${NOBODY};300;1\n${WATER};450;2`, { look });
    expect(look.mock.calls.map(([barcode]) => barcode).sort()).toEqual([NOBODY, WATER]);
    expect(rows[0]).toMatchObject({ barcode: WATER, nameHy: water.nameHy, brand: "Ջերմուկ", adgCode: "2201", price: 450, qty: 24 });
    expect({ errors, unknown, later }).toEqual({ errors: [], unknown: [NOBODY], later: [] });
    expect(searching).toBe(0);
  });

  it("не успели за отведённое время: остаток спрашивает в следующий раз, ответившие второй раз не трогает", async () => {
    const look = vi.fn(async (barcode: string) => remember(barcode, null));
    expect((await read(`${WATER};450;1\n${JUICE};300;1`, { look, budget: 0 })).searching).toBe(2);
    expect(look).not.toHaveBeenCalled();
    expect((await read(`${WATER};450;1\n${JUICE};300;1`, { look })).searching).toBe(0);
    await read(`${WATER};450;1\n${JUICE};300;1`, { look });
    expect(look).toHaveBeenCalledTimes(2);
  });

  it("каталоги молчат: файл не ходит по кругу", async () => {
    const look = vi.fn(async () => null);
    expect((await read(`${WATER};450;1`, { look })).searching).toBe(0);
    expect((await read(`${WATER};450;1`, { look })).searching).toBe(0);
    expect(look).toHaveBeenCalledTimes(1);
    expect(recall(WATER)).toBeUndefined();
  });

  it("за сутки для файлов спрашивает не больше тысячи товаров, сканеру продавца остаётся запас", async () => {
    Object.assign(shared("import-asked", () => ({})), { day: new Date().toISOString().slice(0, 10), count: 999 });
    const look = vi.fn(async () => null);
    const { searching, later } = await read(`${WATER};450;1\n${JUICE};300;1`, { look });
    expect(look).toHaveBeenCalledTimes(1);
    expect(searching).toBe(0);
    expect(later.sort()).toEqual([WATER, JUICE].sort());
  });

  it("товар уже есть в магазине: название и код остаются его, каталоги не спрашиваем", async () => {
    const look = vi.fn(async () => null);
    const own = [{ barcodes: [WATER], nameHy: "Իմ ջուրը", nameRu: "Моя вода", brand: "", adgCode: "2202" }];
    const { rows } = await read(`${WATER};500;`, { look }, own);
    expect(rows[0]).toMatchObject({ nameHy: "Իմ ջուրը", nameRu: "Моя вода", adgCode: "2202", price: 500 });
    expect(look).not.toHaveBeenCalled();
  });

  it("склад загружает знакомые товары и отвечает, каких штрихкодов никто не знает", async () => {
    const store = await registerStore({ storeName: "Շուկա", ownerName: "Անի", email: "import@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
    remember(WATER, water);
    remember(NOBODY, null);
    const body = new FormData();
    body.set("file", new File([new Uint8Array(file(`${WATER};450;24\n${NOBODY};300;1`))], "price.csv"));
    const session = signSession({ userId: store.user.id, organizationId: store.organizationId, storeId: store.storeId, role: "owner", name: "Անի", branchId: null, terminalId: null, exp: Date.now() + 60_000 });
    const answer = await (await importGoods(new Request("https://shop.test/api/stock", { method: "POST", headers: { authorization: `Bearer ${session}` }, body }))).json();
    expect(answer).toMatchObject({ imported: 1, created: 1, unknown: [NOBODY], later: [], errorCount: 0 });
    expect(await listProducts(store.storeId)).toEqual([expect.objectContaining({ nameHy: water.nameHy, salePriceAmd: 450, stockQty: 24, barcodes: [WATER] })]);
  });
});
