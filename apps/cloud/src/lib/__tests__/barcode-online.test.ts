import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as openStatus } from "../../app/api/admin/catalog/open/route";
import { GET as lookup } from "../../app/api/catalog/lookup/route";
import { missedBarcodes, recall, remember } from "../barcode-journal";
import { isWorldBarcode, lookupOnline } from "../barcode-online";
import { sureForShelf } from "../classifiers";
import { getStore, listProducts, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { listMasterCatalog, openToPublicItem } from "../master-catalog";
import { shared } from "../shared-state";
import { emptyDatabase } from "../types";

const JUICE = "4860008432199";
const WATER = "4850013000094";
const UNKNOWN = "48517867";

type Answers = Record<string, { kz?: unknown; world?: unknown; shelf?: { hy: unknown[]; ru: unknown[] }; status?: number }>;
/** Каталоги отвечают так, как настоящие: казахстанский списком, мировой карточкой или 404, магазины найденными товарами. */
function catalogs(answers: Answers) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    calls.push(input);
    const code = /(\d{8,14})(&|$)/.exec(input)![1]!;
    const answer = answers[code] ?? {};
    if (answer.status) return new Response("", { status: answer.status });
    if (input.includes("nct.gov.kz")) return Response.json(answer.kz ?? []);
    if (input.includes("api.buy.am")) return Response.json({ code: 200, data: { products: { items: answer.shelf?.[new Headers(init?.headers).get("content-language") as "hy" | "ru"] ?? [] } } });
    return answer.world ? Response.json(answer.world) : Response.json({ error: "unknown_product" }, { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const goods = (id: number, ean: string, name: string, brand?: string) => ({ id, name, filters: brand ? [{ name: "Արտադրման երկիր", data: [{ value: "Հայաստան" }] }, { name: "Բրենդ", data: [{ value: brand }] }] : [], variants: [{ ean }] });
const card = (gtin: string, name: string, more: object = {}) => ({ gtin, name, confidence: "medium", sources: ["open_facts"], ...more });

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  vi.stubEnv("STORAGE_DIR", mkdtempSync(path.join(os.tmpdir(), "mp-online-")));
  vi.stubEnv("BARCODE_ONLINE", "on");
  shared("barcode-online", () => new Map()).clear();
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("поиск во внешних каталогах", () => {
  it("берёт понятное название из государственного каталога, фирму из мирового, и второй раз не спрашивает", async () => {
    const { fetchImpl, calls } = catalogs({
      [WATER]: {
        kz: [
          { gtin: WATER, name_ru: "ВОДА ДЖЕРМУК МИНЕРАЛЬНАЯ ГАЗ 1Л П.Б", product_type: 1, ntin_isdeactivated: true },
          { gtin: WATER, name_ru: "Минеральная вода Джермук  1л", product_type: 1, ntin_isdeactivated: false },
        ],
        world: card(WATER, "Jermuk mineral water", { brand: "Jermuk" }),
      },
    });
    const first = await lookupOnline(WATER, fetchImpl);
    expect(first).toMatchObject({ name: "Минеральная вода Джермук 1 л", brand: "Jermuk", source: "kazakhstan_catalog" });
    expect(calls).toHaveLength(4);
    expect(await lookupOnline(WATER, fetchImpl)).toEqual(first);
    expect(calls).toHaveLength(4);
  });

  it("у магазинов Армении берёт готовые названия на двух языках, марку без формы компании и код ԱՏԳ по первому слову", async () => {
    const code = "4850022610154";
    const { fetchImpl } = catalogs({
      [code]: {
        shelf: {
          hy: [goods(1, "4850000000015", "Ուրիշ ապրանք"), goods(2, code, "Պաղպաղակ «Փինք Բերրի» վանիլ, շոկոլադ 500գր\r\n", 'ООО "Pink Berry"  ')],
          ru: [goods(1, "4850000000015", "Другой товар"), goods(2, code, 'Мороженое "Пинк Берри" ваниль, шоколад 500г')],
        },
        kz: [{ gtin: code, name_ru: "МОРОЖЕНОЕ ПИНК 500Г", product_type: 1 }],
      },
    });
    const found = await lookupOnline(code, fetchImpl);
    expect(found).toMatchObject({ name: "Мороженое Пинк Берри ваниль, шоколад 500 г", nameHy: "Պաղպաղակ Փինք Բերրի վանիլ, շոկոլադ 500 գ", brand: "Pink Berry", source: "buy_am" });
    expect(openToPublicItem(found!)).toMatchObject({ nameHy: found!.nameHy, nameRu: found!.name, brand: "Pink Berry", atgCode: "2105" });
  });

  it("названия на двух языках спорят: код ԱՏԳ выбирает человек", () => {
    expect(sureForShelf("Հյութ Sandora 1 լ խնձոր", "Сок Sandora 1 л яблоко")).toBe("2009");
    expect(sureForShelf("Կպչուն ժապավեն Careplast 20 հատ", "Полоски первой помощи Careplast 20 шт")).not.toBe("3919");
    expect(sureForShelf("Նեկտար Sandora մանգո", "Нектар Sandora манго")).toBe("");
  });

  it("когда появился новый каталог, ненайденное спрашивает заново, не дожидаясь трёх дней", () => {
    remember(UNKNOWN, null);
    remember(WATER, { barcode: WATER, name: "Вода", brand: "", category: "", atgCode: "", source: "uhtt" });
    expect(recall(UNKNOWN)).toBeNull();
    const file = path.join(process.env.STORAGE_DIR!, "barcodes-asked.db");
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const old = new DatabaseSync(file);
    old.exec("PRAGMA user_version = 1");
    old.close();
    shared("barcode-journal", () => ({ db: null, openedFor: "" })).openedFor = "";
    expect(recall(UNKNOWN)).toBeUndefined();
    expect(recall(WATER)?.name).toBe("Вода");
  });

  it("чужой товар под нашим штрихкодом не берёт: у площадок под кодами соседних стран он почти всегда случайный", async () => {
    const wrong = { confidence: "low", sources: ["nudger"] };
    const { fetchImpl } = catalogs({
      [JUICE]: { world: card(JUICE, "Makeup mirror with lights", wrong) },
      "4000417025005": { world: card("4000417025005", "Ritter Sport Marzipan", wrong) },
      "9780306406157": { world: card("9780306406157", "Book") },
    });
    expect(await lookupOnline(JUICE, fetchImpl)).toBeNull();
    expect((await lookupOnline("4000417025005", fetchImpl))?.name).toBe("Ritter Sport Marzipan");
    expect(await lookupOnline("9780306406157", fetchImpl)).toBeNull();
  });

  it("каталог молчит: товар не ждём, код попадает в список ненайденных и спрашивается снова", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const down = catalogs({ [UNKNOWN]: { status: 503 } });
    expect(await lookupOnline(UNKNOWN, down.fetchImpl)).toBeNull();
    expect(recall(UNKNOWN)).toBeUndefined();
    expect(missedBarcodes()).toMatchObject([{ barcode: UNKNOWN, asks: 1 }]);
    await lookupOnline(UNKNOWN, down.fetchImpl);
    await lookupOnline(UNKNOWN, down.fetchImpl);
    expect(quiet).toHaveBeenCalledTimes(3);
    // после трёх отказов подряд каталог какое-то время не трогаем
    await lookupOnline(UNKNOWN, down.fetchImpl);
    expect(down.calls).toHaveLength(12);
    quiet.mockRestore();
  });

  it("чего нет ни в одном каталоге, помнит три дня", async () => {
    const { fetchImpl, calls } = catalogs({});
    expect(await lookupOnline(UNKNOWN, fetchImpl)).toBeNull();
    expect(await lookupOnline(UNKNOWN, fetchImpl)).toBeNull();
    expect(calls).toHaveLength(4);
    expect(missedBarcodes()).toMatchObject([{ barcode: UNKNOWN, asks: 2 }]);
    expect(recall(UNKNOWN, Date.now() + 4 * 24 * 3_600_000)).toBeUndefined();
  });

  it("коды весов, самого магазина и обрывки сканера наружу не уходят", async () => {
    for (const code of ["2000001000014", "2912345006789", "485000100106", "4850001001066", "12345", "00000000", "' OR 1=1"]) expect(isWorldBarcode(code), code).toBe(false);
    const { fetchImpl, calls } = catalogs({});
    await lookupOnline("2000001000014", fetchImpl);
    expect(calls).toHaveLength(0);
  });
});

describe("карточка товара", () => {
  const shop = async () => {
    const { storeId } = await registerStore({ storeName: "Shop", ownerName: "Owner", email: "shop@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
    return (await getStore(storeId))!;
  };

  it("касса получает название на двух языках и код ԱՏԳ, а чужая запись в общую базу дословно не попадает", async () => {
    vi.stubGlobal("fetch", catalogs({ [JUICE]: { world: card(JUICE, "Grapefruit juice", { brand: "Sandora" }) } }).fetchImpl);
    const store = await shop();
    const res = await lookup(new Request(`https://shop.test/api/catalog/lookup?barcode=${JUICE}`, { headers: { authorization: `Bearer ${store.syncToken}` } }));
    const { item } = (await res.json()) as { item: Record<string, string> };
    expect(item).toMatchObject({ nameRu: "Сок грейпфрутовый Sandora", nameHy: "Գրեյպֆրուտի հյութ Sandora", brand: "Sandora", atgCode: "2009" });
    const save = (sku: string, nameHy: string) => upsertProduct(store.id, { sku, nameHy, nameRu: item.nameRu!, adgCode: "2009", salePriceAmd: 900, barcodes: [JUICE], brand: "Sandora" });
    await save("1", item.nameHy!);
    expect(await listProducts(store.id)).toHaveLength(1);
    expect((await listMasterCatalog()).some((row) => row.barcode === JUICE)).toBe(false);
    await save("1", "Հյութ գրեյպֆրուտ 1 լ");
    expect((await listMasterCatalog()).find((row) => row.barcode === JUICE)?.nameHy).toBe("Հյութ գրեյպֆրուտ 1 լ");
  });

  it("товар в базе подписан только по-русски: армянское название берёт у магазинов, остальное своё", async () => {
    const code = "4600000000015";
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const file = path.join(process.env.STORAGE_DIR!, "small.db");
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE brand (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE category (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE product (gtin INTEGER PRIMARY KEY, name TEXT, brand INTEGER, category INTEGER, source INTEGER); INSERT INTO brand VALUES (1, 'Луч'); INSERT INTO product VALUES (${code}, 'Пенал справочный Луч', 1, NULL, 1)`);
    db.close();
    vi.stubEnv("OPEN_CATALOG_FILE", file);
    const { fetchImpl, calls } = catalogs({ [code]: { shelf: { hy: [goods(1, code, "Գրչատուփ «Լուչ»")], ru: [goods(1, code, 'Пенал "Луч"')] } } });
    vi.stubGlobal("fetch", fetchImpl);
    const store = await shop();
    const ask = async () => ((await (await lookup(new Request(`https://shop.test/api/catalog/lookup?barcode=${code}`, { headers: { authorization: `Bearer ${store.syncToken}` } }))).json()) as { item: Record<string, string> }).item;
    expect(await ask()).toMatchObject({ nameHy: "Գրչատուփ Լուչ", nameRu: "Пенал Луч", brand: "Луч", source: "buy_am" });
    await ask();
    expect(calls).toHaveLength(2);
    expect(calls.every((url) => url.includes("api.buy.am"))).toBe(true);
  });

  it("список ненайденных видит только владелец платформы", async () => {
    remember(UNKNOWN, null);
    expect((await openStatus(new Request("https://shop.test/api/admin/catalog/open"))).status).toBe(403);
  });
});
