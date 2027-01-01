import { calmCase, cleanBrand, cleanName, nameScore, registryName, shelfName } from "@marketpro/shared";
import type { OpenProduct } from "./open-catalog";
import { askLater, nextLater, noteAsk, recall, remember, shelfDue, settleLater } from "./barcode-journal";
import { shared } from "./shared-state";

/**
 * Штрихкод, которого нет ни у магазинов, ни в скачанной базе, сервер спрашивает у пяти каталогов:
 * - buy.am: витрины супермаркетов Армении, настоящие армянские и русские названия;
 * - brand.am: Регистр товаров Армении. Небольшим армянским производителям он сам выдаёт коды (585…, 185…), которых нет больше нигде;
 * - Национальный каталог товаров Казахстана: государственный, 36 млн карточек, названия на русском;
 * - barcode.tn3w.dev: 138 млн товаров со всего мира (ODbL 1.0), собранных из открытых источников;
 * - barcode-list.ru: названия, которые вписали сами магазины России и соседей. Просит не чаще раза в десять секунд.
 * Ответ запоминается, второй раз о том же коде никого не спрашиваем.
 */

const AGENT = "MarketPro/1.0 (+https://marketpro.am/legal/about)";
/** Касса ждёт ответа сайта 4 секунды, вместе с дорогой туда и обратно. */
const WAIT_MS = 2_500;
/** Каталог не ответил несколько раз подряд: какое-то время магазины его не ждут. */
const FAILS = 3;
const REST_MS = 60_000;

type Fetch = typeof fetch;
interface Catalog {
  name: string;
  /** undefined: сейчас спрашивать нельзя, спросим позже. */
  ask: (barcode: string, fetchImpl: Fetch) => Promise<OpenProduct | null | undefined>;
}

const health = shared("barcode-online", () => new Map<string, { fails: number; until: number }>());
const asking = shared("barcode-asking", () => new Map<string, Promise<OpenProduct | null>>());

async function get(url: string, fetchImpl: Fetch, headers: Record<string, string>): Promise<Response | null> {
  const res = await fetchImpl(url, { headers: { "user-agent": AGENT, ...headers }, signal: AbortSignal.timeout(WAIT_MS), redirect: "error" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}
const json = async (url: string, fetchImpl: Fetch, headers: Record<string, string> = {}): Promise<unknown> => (await get(url, fetchImpl, { accept: "application/json", ...headers }))?.json() ?? null;
const page = async (url: string, fetchImpl: Fetch): Promise<string> => (await (await get(url, fetchImpl, { accept: "text/html" }))?.text()) ?? "";
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const text = (value: unknown): string => (typeof value === "string" ? value : "");

interface RegistryCard {
  name_ru?: unknown;
  gtin?: unknown;
  product_type?: unknown;
  ntin_isdeactivated?: unknown;
}

const registry: Catalog = {
  name: "nct.gov.kz",
  async ask(barcode, fetchImpl) {
    const cards = await json(`https://nct.gov.kz/api/integration/ofd/search_ofd/?tin=${barcode}`, fetchImpl);
    if (!Array.isArray(cards)) return null;
    const names = (cards as RegistryCard[])
      // 1: товар; работы и услуги не нужны
      .filter((card) => Number(text(card.gtin)) === Number(barcode) && (card.product_type ?? 1) === 1)
      // карточку-дубль каталог сам помечает, но если другой нет, годится и она
      .map((card) => ({ name: registryName(text(card.name_ru)), old: card.ntin_isdeactivated === true }))
      .filter((card) => card.name)
      .sort((a, b) => Number(a.old) - Number(b.old) || nameScore(b.name) - nameScore(a.name));
    return names[0] ? { barcode, name: names[0].name, brand: "", category: "", atgCode: "", source: "kazakhstan_catalog" } : null;
  },
};

interface WorldCard {
  gtin?: unknown;
  name?: unknown;
  brand?: unknown;
  confidence?: unknown;
  sources?: unknown;
  derived?: { category?: { path?: unknown } };
}

/** Здесь продавцы площадок вписывают чужой товар под первым попавшимся кодом. */
const MARKETPLACES = new Set(["nudger", "pricelists"]);
/** Россия и соседи: проверка на случайных кодах показала, что у площадок под ними почти всегда чужой товар. */
const NEIGHBOURS = /^(4[678]\d|626)\d{10}$/;
const NOT_FOR_SHOP = /^(Media|Mature)\b/i;

const world: Catalog = {
  name: "barcode.tn3w.dev",
  async ask(barcode, fetchImpl) {
    const card = (await json(`https://barcode.tn3w.dev/api/gtin/${barcode}`, fetchImpl)) as WorldCard | null;
    if (!card || Number(text(card.gtin)) !== Number(barcode)) return null;
    const sources = Array.isArray(card.sources) ? card.sources.map(String) : [];
    const doubtful = card.confidence === "low" || sources.every((source) => MARKETPLACES.has(source));
    if (doubtful && (barcode.length === 8 || NEIGHBOURS.test(barcode.padStart(13, "0")))) return null;
    const path = text(card.derived?.category?.path);
    const name = calmCase(cleanName(text(card.name)));
    if (!name || NOT_FOR_SHOP.test(path)) return null;
    return { barcode, name, brand: cleanBrand(text(card.brand)), category: "", atgCode: "", source: "open_barcodes" };
  },
};

interface ShelfItem {
  id?: unknown;
  name?: unknown;
  category?: { name?: unknown };
  filters?: Array<{ name?: unknown; data?: Array<{ value?: unknown }> }>;
  variants?: Array<{ ean?: unknown }>;
}

/**
 * Скопировать витрину целиком нельзя без согласия buy.am (закон Армении об авторском праве, ст. 59), а узнать об одном
 * товаре можно (ст. 60). Поэтому спрашиваем только код, который магазин сейчас держит в руках, и не больше DAY_LIMIT в сутки.
 */
const DAY_LIMIT = 3_000;
const spent = shared("barcode-day", () => ({ day: "", asks: new Map<string, number>() }));
function spend(catalog: string): boolean {
  const day = new Date().toISOString().slice(0, 10);
  if (spent.day !== day) {
    spent.day = day;
    spent.asks.clear();
  }
  const asks = spent.asks.get(catalog) ?? 0;
  spent.asks.set(catalog, asks + 1);
  return asks < DAY_LIMIT;
}
const BRAND = /^(բրենդ|бренд|brand)$/i;
/** «ООО "Sandora"» → «Sandora»: в карточке нужна марка, а не форма компании. */
const COMPANY = /(^|\s)(ооо|оао|зао|ао|пао|тоо|чп|ип|сп|ltd|llc|inc|gmbh|սպը|փբը|բբը|օօօ)\.?(?=\s|$)/giu;

const shelf: Catalog = {
  name: "buy.am",
  async ask(barcode, fetchImpl) {
    if (!spend("buy.am")) return null;
    const ask = async (language: string): Promise<ShelfItem[]> => {
      const body = (await json(`https://api.buy.am/search?term=${barcode}&supplierType=all&take=5&skip=0`, fetchImpl, { "content-language": language })) as { data?: { products?: { items?: ShelfItem[] } } } | null;
      // поиск отвечает и похожими товарами: нужен только тот, у которого этот код
      return (body?.data?.products?.items ?? []).filter((item) => item.variants?.some((variant) => text(variant.ean) === barcode));
    };
    const [armenian, russian] = await Promise.all([ask("hy"), ask("ru")]);
    const named = armenian.map((item) => ({ item, name: shelfName(text(item.name)) })).filter((row) => /[ա-և]/i.test(row.name));
    // один товар продают несколько магазинов: берём самое понятное название
    const best = named.sort((a, b) => nameScore(b.name) - nameScore(a.name) || b.name.length - a.name.length)[0];
    if (!best) return null;
    const sameFirst = [...russian].sort((a, b) => Number(b.id === best.item.id) - Number(a.id === best.item.id));
    const inRussian = sameFirst.map((item) => shelfName(text(item.name)));
    const brandOf = (item: ShelfItem) => cleanBrand(text(item.filters?.find((filter) => BRAND.test(text(filter.name)))?.data?.[0]?.value).replace(/["«»]/g, " ").replace(COMPANY, " "));
    const brand = [best.item, ...armenian].map(brandOf).find(Boolean) ?? "";
    return { barcode, name: inRussian.find((name) => /[а-яё]/i.test(name)) ?? best.name, nameHy: best.name, section: [text(best.item.category?.name).trim(), text(sameFirst[0]?.category?.name).trim()], brand, category: "", atgCode: "", source: "buy_am" };
  },
};

/** «Նուշ աղի, բոված ԲԱԿԱ 90 գր»: марка в Регистре написана заглавными. */
const CAPITALS = /(?<!\p{L})\p{Lu}[\p{Lu}'’.-]{2,}(?:\s\p{Lu}[\p{Lu}'’.-]{2,})?(?!\p{L})/u;

const register: Catalog = {
  name: "brand.am",
  async ask(barcode, fetchImpl) {
    if (!spend("brand.am")) return null;
    const ask = async (language: "a" | "r") => {
      const html = await page(`https://brand.am/products/?l=${language}&barcode=${barcode}`, fetchImpl);
      if (!html.includes(`BarCode: ${barcode}<`)) return null;
      const raw = plain(/<h1 class="GN1">([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "");
      const maker = plain(/(?:Արտադրող՝|Производитель:)<\/span><\/td><td><span[^>]*>([\s\S]*?)<\/span>/i.exec(html)?.[1] ?? "");
      const sections = [...html.matchAll(/class="linkpath">([^<]*)</g)].map((match) => match[1]!.trim());
      return { raw, name: shelfName(raw), maker, section: sections.at(-1) ?? "" };
    };
    const [armenian, russian] = await Promise.all([ask("a"), ask("r")]);
    if (!armenian?.name || !/[ա-և]/i.test(armenian.name)) return null;
    // имя частного предпринимателя это не марка
    const company = /(^|\s)(ԱՁ|ИП)(\s|$)/.test(armenian.maker) ? "" : cleanBrand(armenian.maker.replace(/["«»]/g, " ").replace(COMPANY, " "));
    const brand = CAPITALS.exec(armenian.raw)?.[0] ?? company;
    return { barcode, name: russian?.name || armenian.name, nameHy: armenian.name, section: [armenian.section, russian?.section ?? ""], brand, category: "", atgCode: "", source: "brand_am" };
  },
};

/** barcode-list.ru просит в robots.txt не чаще раза в 10 секунд: остальные коды ждут своей очереди. */
const PAUSE_MS = 10_500;
const turn = shared("barcode-list-turn", () => ({ next: 0, timer: null as ReturnType<typeof setTimeout> | null }));

const people: Catalog = {
  name: "barcode-list.ru",
  async ask(barcode, fetchImpl) {
    if (Date.now() < turn.next) return undefined;
    turn.next = Date.now() + PAUSE_MS;
    const html = await page(`https://barcode-list.ru/barcode/RU/${encodeURIComponent("Поиск")}.htm?barcode=${barcode}`, fetchImpl);
    const names = [...html.matchAll(/<tr[\s\S]*?<\/tr>/gi)]
      .map((row) => [...row[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => plain(cell[1]!)))
      .filter((cells) => cells[1] === barcode && cells[2])
      .map((cells) => {
        // «Кофе "монарх" 190 г»: в кавычках марка. МРЦ это цена на пачке сигарет
        const name = registryName(cells[2]!.replace(/\s?мрц\s?[\d.,]*/gi, " "));
        const brand = /"([^"]{2,30})"/.exec(name)?.[1]?.trim() ?? "";
        return { name: shelfName(name.replace(/"\s*(\p{Ll})/gu, (_, letter: string) => `"${letter.toUpperCase()}`)), brand: cleanBrand(brand.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())), votes: Number(cells[4]) || 0 };
      })
      .filter((row) => (row.name.match(/\p{L}/gu) ?? []).length >= 4)
      // один код вписывают по-разному: верим тому, что повторили чаще, потом самому понятному
      .sort((a, b) => b.votes - a.votes || nameScore(b.name) - nameScore(a.name) || b.name.length - a.name.length);
    return names[0] ? { barcode, name: names[0].name, brand: names[0].brand, category: "", atgCode: "", source: "barcode_list" } : null;
  },
};

/** Коды, до которых очередь не дошла сразу, спрашиваем потом сами: при следующем скане название уже готово. */
function workLater(fetchImpl: Fetch, delay = Math.max(0, turn.next - Date.now()) + 50): void {
  if (turn.timer) return;
  turn.timer = setTimeout(async () => {
    turn.timer = null;
    const code = nextLater();
    if (!code) return;
    const answer = await askCatalog(people, code, fetchImpl);
    if (answer !== undefined) settleLater(code, answer);
    // каталог молчит или его только что спросил магазин: пробуем позже, а не сразу
    workLater(fetchImpl, answer === undefined ? REST_MS : PAUSE_MS);
  }, delay);
  turn.timer.unref?.();
}

const CATALOGS: readonly Catalog[] = [shelf, register, registry, world, people];
/** У этих каталогов название уже на армянском. */
const ARMENIAN: readonly Catalog[] = [shelf, register];

/** undefined: каталог не ответил. */
async function askCatalog(catalog: Catalog, barcode: string, fetchImpl: Fetch): Promise<OpenProduct | null | undefined> {
  const state = health.get(catalog.name);
  if (state && state.fails >= FAILS && Date.now() < state.until) return undefined;
  try {
    const answer = await catalog.ask(barcode, fetchImpl);
    health.delete(catalog.name);
    return answer;
  } catch (error) {
    const fails = (state?.fails ?? 0) + 1;
    health.set(catalog.name, { fails, until: Date.now() + REST_MS });
    if (fails === FAILS) console.error(`${catalog.name} does not answer:`, (error as Error).message);
    return undefined;
  }
}

/** Готовые армянские названия, потом каталоги, потом то, что вписали чужие магазины. */
const trust = (item: OpenProduct) => (item.nameHy ? 2 : item.source === "barcode_list" ? 0 : 1);

/** before: что о коде уже знали. Если новый ответ не лучше, остаётся прежний. */
async function askAll(barcode: string, fetchImpl: Fetch, catalogs: readonly Catalog[], before: OpenProduct | null = null): Promise<OpenProduct | null> {
  const answers = await Promise.all(catalogs.map((catalog) => askCatalog(catalog, barcode, fetchImpl)));
  const found = [...answers, before]
    .filter((answer): answer is OpenProduct => Boolean(answer))
    .sort((a, b) => trust(b) - trust(a) || nameScore(b.name) - nameScore(a.name));
  const best = found[0] ? { ...found[0], brand: found.find((item) => item.brand)?.brand ?? "" } : null;
  // остальные каталоги ответили, а barcode-list.ru ждёт своей очереди: второй раз остальных не спрашиваем
  const waiting = (index: number) => catalogs[index] === people && answers[index] === undefined;
  remember(barcode, best, answers.every((answer, index) => answer !== undefined || waiting(index)));
  if (!best && answers.some((_, index) => waiting(index))) askLater(barcode);
  if (catalogs.includes(people)) workLater(fetchImpl);
  return best;
}

/** Коды весов и самого магазина, купоны и обрывки сканера каталоги не знают и знать не должны. */
export function isWorldBarcode(barcode: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(barcode)) return false;
  const full = barcode.padStart(14, "0");
  const sum = [...full.slice(0, 13)].reduce((acc, digit, index) => acc + Number(digit) * (index % 2 === 0 ? 3 : 1), 0);
  if ((10 - (sum % 10)) % 10 !== Number(full[13])) return false;
  if (barcode.length === 8) return !/^[02]/.test(barcode);
  return !/^(0[245]|2|97[789]|98|99)/.test(full.slice(1));
}

/** Товар из внешних каталогов. null: его там нет или каталоги не ответили; магазин заполнит карточку сам. */
export const lookupOnline = (barcode: string, fetchImpl: Fetch = fetch): Promise<OpenProduct | null> => lookup(barcode, fetchImpl, CATALOGS);

/** Армянское название товара, который в базе уже есть, но подписан только по-русски. */
export const lookupShelf = (barcode: string, fetchImpl: Fetch = fetch): Promise<OpenProduct | null> => lookup(barcode, fetchImpl, [shelf]);

async function lookup(barcode: string, fetchImpl: Fetch, catalogs: readonly Catalog[]): Promise<OpenProduct | null> {
  const code = barcode.trim();
  if (process.env.BARCODE_ONLINE === "off" || !isWorldBarcode(code)) return null;
  const known = recall(code);
  const again = Boolean(known && !known.nameHy && shelfDue(code));
  if (known !== undefined && !again) {
    noteAsk(code);
    return known;
  }
  // два сотрудника сканируют один и тот же новый товар: каталоги спрашиваем один раз
  const running = asking.get(code);
  if (running) return running;
  const request = (again ? askAll(code, fetchImpl, ARMENIAN, known) : askAll(code, fetchImpl, catalogs)).finally(() => asking.delete(code));
  asking.set(code, request);
  return request;
}
