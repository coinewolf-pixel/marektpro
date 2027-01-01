import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as openStatus } from "../../app/api/admin/catalog/open/route";
import { GET as lookup } from "../../app/api/catalog/lookup/route";
import { missedBarcodes, nextLater, recall, remember } from "../barcode-journal";
import { isWorldBarcode, lookupOnline } from "../barcode-online";
import { sureForRussian, sureForShelf } from "../classifiers";
import { getStore, listProducts, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { listMasterCatalog, lookupBarcode, openToPublicItem } from "../master-catalog";
import { shared } from "../shared-state";
import { emptyDatabase } from "../types";

const JUICE = "4860008432199";
const WATER = "4850013000094";
const UNKNOWN = "48517867";

type Answers = Record<string, { kz?: unknown; world?: unknown; shelf?: { hy: unknown[]; ru: unknown[] }; register?: { a: string; r: string }; people?: string; status?: number }>;
/** Каталоги отвечают так, как настоящие: казахстанский списком, мировой карточкой или 404, магазины найденными товарами. */
function catalogs(answers: Answers) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    calls.push(input);
    const code = /(\d{8,14})(&|$)/.exec(input)![1]!;
    const answer = answers[code] ?? {};
    if (input.includes("brand.am")) return new Response(answer.register?.[new URL(input).searchParams.get("l") as "a" | "r"] ?? "<html>нет</html>", { status: answer.status ?? 200 });
    if (input.includes("barcode-list.ru")) return new Response(answer.people ?? "<html></html>", { status: answer.status ?? 200 });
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
  const turn = shared("barcode-list-turn", () => ({ next: 0, timer: null as ReturnType<typeof setTimeout> | null }));
  if (turn.timer) clearTimeout(turn.timer);
  Object.assign(turn, { next: 0, timer: null });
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
    expect(calls).toHaveLength(7);
    expect(await lookupOnline(WATER, fetchImpl)).toEqual(first);
    expect(calls).toHaveLength(7);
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

  it("товар маленького армянского производителя берёт в Регистре: марка из названия, а имя предпринимателя не марка", async () => {
    const card = (name: string, maker: string, label: string, sections: string[]) =>
      `<a class="linkpath">${sections[0]}</a> <a class="linkpath">${sections[1]}</a><TABLE><TR><TD><H1 class="GN1">${name}</H1><H2 class="EAN">BarCode: 5853431600128</H2><Table><TR><TD><span class="GParN">${label}</span></TD><TD><span class="GParVal">${maker} </span></TD></TR></Table>`;
    const answer = (name: string) => ({
      a: card(name, "ՆՈՐԱ ԳՐԻԳՈՐՅԱՆ ԱՁ", "Արտադրող՝", ["Քաղցրավենիք", "Ընկուզեղեն, չրեր"]),
      r: card("Миндаль соленый, жареный БАКА 90 г", "ИП НОРА ГРИГОРЯН", "Производитель:", ["Сладости", "Орехи, сухофрукты"]),
    });
    const one = catalogs({ "5853431600128": { register: answer("Նուշ աղի, բոված ԲԱԿԱ 90 գր") } });
    expect(await lookupOnline("5853431600128", one.fetchImpl)).toMatchObject({ nameHy: "Նուշ աղի, բոված ԲԱԿԱ 90 գ", name: "Миндаль соленый, жареный БАКА 90 г", brand: "ԲԱԿԱ", section: ["Ընկուզեղեն, չրեր", "Орехи, сухофрукты"], source: "brand_am" });
  });

  it("barcode-list.ru спрашивает не чаще раза в десять секунд, остальное доспрашивает сам", async () => {
    const row = (code: string, name: string, votes: number) => `<tr><td>1</td><td>${code}</td><td><a>${name}</a></td><td>ШТ.</td><td>${votes}</td></tr>`;
    const [olives, coffee] = ["4813515006018", "4607001773030"];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const { fetchImpl, calls } = catalogs({
        [olives]: { people: row(olives, "МАСЛИНЫ", 1) + row(olives, "МАСЛИНЫ VITLY БЕЗ КОСТОЧКИ 280 ГР", 3) + row("4813515006001", "ОЛИВКИ", 9) },
        [coffee]: { people: row(coffee, "КОФЕ &quot;МОНАРХ&quot; 190ГР МРЦ 290", 1) },
      });
      expect(await lookupOnline(olives, fetchImpl)).toMatchObject({ name: "Маслины Vitly без косточки 280 г", source: "barcode_list" });
      expect(await lookupOnline(coffee, fetchImpl)).toBeNull();
      // остальные каталоги уже ответили: второй раз их не спрашиваем, а этот код ждёт очереди
      expect(recall(coffee)).toBeNull();
      expect(nextLater()).toBe(coffee);
      await vi.advanceTimersByTimeAsync(11_000);
      await vi.waitFor(() => expect(recall(coffee)).toMatchObject({ name: "Кофе Монарх 190 г", brand: "Монарх" }));
      expect(nextLater()).toBeNull();
      expect(calls.filter((url) => url.includes("barcode-list.ru"))).toHaveLength(2);
      expect(missedBarcodes()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("названия на двух языках спорят: код ԱՏԳ выбирает человек", () => {
    expect(sureForShelf("Հյութ Sandora 1 լ խնձոր", "Сок Sandora 1 л яблоко")).toBe("2009");
    expect(sureForShelf("Կպչուն ժապավեն Careplast 20 հատ", "Полоски первой помощи Careplast 20 шт")).not.toBe("3919");
    expect(sureForShelf("Նեկտար Sandora մանգո", "Нектар Sandora манго")).toBe("");
    // «мел.» это «мелочи», а не мел
    expect(sureForShelf("Զամբյուղ Haixin 34x24x18 սմ", "Корзина д/мел. Haixin 34x24x18 см")).not.toBe("9609");
    expect(sureForShelf("Բերանի խոռոչի ողողիչ Գամ 300 մլ", "Опол.д/рта Gum 300 мл", ["Բերանի խոռոչի ողողիչ", "Ополаскиватель для полости рта"])).toBe("3306");
    expect(sureForShelf("Միցելյար ջուր Լ Օրեալ 200 մլ", "Мицелярная вода Loreal 200 мл")).toBe("3304");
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

  it("ответ без армянского названия раз в месяц сверяет с магазинами Армении и заменяет лучшим", async () => {
    const day = 24 * 3_600_000;
    const russian = { barcode: JUICE, name: "Сок Sandora грейпфрут 1 л", brand: "Sandora", category: "", atgCode: "", source: "kazakhstan_catalog" as const };
    const { fetchImpl, calls } = catalogs({ [JUICE]: { shelf: { hy: [goods(1, JUICE, "Գրեյպֆրուտի հյութ Sandora 1 լ")], ru: [goods(1, JUICE, "Сок грейпфрутовый Sandora 1 л")] } } });
    remember(JUICE, russian, true, new Date(Date.now() - 2 * day));
    expect((await lookupOnline(JUICE, fetchImpl))?.nameHy).toBeUndefined();
    expect(calls).toHaveLength(0);

    remember(JUICE, russian, true, new Date(Date.now() - 31 * day));
    expect(await lookupOnline(JUICE, fetchImpl)).toMatchObject({ nameHy: "Գրեյպֆրուտի հյութ Sandora 1 լ", brand: "Sandora", source: "buy_am" });
    expect(calls.every((url) => /buy\.am|brand\.am/.test(url))).toBe(true);
    const asked = calls.length;
    await lookupOnline(JUICE, fetchImpl);
    expect(calls).toHaveLength(asked);

    // у магазинов его тоже нет: прежнее название остаётся
    remember(WATER, { ...russian, barcode: WATER }, true, new Date(Date.now() - 31 * day));
    expect(await lookupOnline(WATER, fetchImpl)).toMatchObject({ name: russian.name });
  });

  it("код ԱՏԳ выбирает по самому товару, а не по вкусу, запаху и рисунку", () => {
    expect(sureForRussian("Дезодорант Rexona Яркий букет 50 мл")).toBe("3307");
    expect(sureForRussian("Легкий питательный крем для тела Чайная роза и жасмин")).toBe("3304");
    expect(sureForRussian("Чипсы Lay's сметана и лук")).toBe("2005");
    expect(sureForRussian("Коляска кукольная № 1")).toBe("9503");
    expect(sureForRussian("Неизвестное нечто")).toBe("");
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
    expect(quiet).toHaveBeenCalledTimes(4);
    // после трёх отказов подряд каталог какое-то время не трогаем
    await lookupOnline(UNKNOWN, down.fetchImpl);
    // barcode-list.ru не чаще раза в десять секунд
    expect(down.calls.filter((url) => url.includes("barcode-list.ru"))).toHaveLength(1);
    expect(down.calls).toHaveLength(19);
    quiet.mockRestore();
  });

  it("чего нет ни в одном каталоге, помнит три дня", async () => {
    const { fetchImpl, calls } = catalogs({});
    expect(await lookupOnline(UNKNOWN, fetchImpl)).toBeNull();
    expect(await lookupOnline(UNKNOWN, fetchImpl)).toBeNull();
    expect(calls).toHaveLength(7);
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

  it("запись магазина «Ծխախոտ» без марки дополняет из каталогов, понятную не трогает и никуда не ходит", async () => {
    const { storeId } = await registerStore({ storeName: "Շուկա", ownerName: "Անի", email: "thin@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
    const { fetchImpl, calls } = catalogs({ [UNKNOWN]: { shelf: { hy: [goods(1, UNKNOWN, "Ծխախոտ Camel Original Legend", "Camel")], ru: [goods(1, UNKNOWN, "Сигареты Camel Original Legend")] } } });
    vi.stubGlobal("fetch", fetchImpl);
    await upsertProduct(storeId, { sku: "1", nameHy: "Ծխախոտ", nameRu: "Сигарет", adgCode: "2402", dep: 1, barcodes: [UNKNOWN] });
    await upsertProduct(storeId, { sku: "2", nameHy: "Ջուր Ջերմուկ 1 լ", nameRu: "Вода Джермук 1 л", adgCode: "2201", dep: 1, barcodes: [WATER], brand: "Ջերմուկ" });
    expect(await lookupBarcode(UNKNOWN)).toMatchObject({ nameHy: "Ծխախոտ Camel Original Legend", nameRu: "Сигареты Camel Original Legend", brand: "Camel", atgCode: "2402", source: "shops" });
    const asked = calls.length;
    expect(await lookupBarcode(WATER)).toMatchObject({ nameHy: "Ջուր Ջերմուկ 1 լ", brand: "Ջերմուկ" });
    expect(calls).toHaveLength(asked);
  });

  it("список ненайденных видит только владелец платформы", async () => {
    remember(UNKNOWN, null);
    expect((await openStatus(new Request("https://shop.test/api/admin/catalog/open"))).status).toBe(403);
  });
});
