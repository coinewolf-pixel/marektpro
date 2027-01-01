import { calmCase, cleanBrand, cleanName, nameScore, registryName, shelfName } from "@marketpro/shared";
import type { OpenProduct } from "./open-catalog";
import { noteAsk, recall, remember } from "./barcode-journal";
import { shared } from "./shared-state";

/**
 * Штрихкод, которого нет ни у магазинов, ни в скачанной базе, сервер спрашивает у трёх каталогов:
 * - buy.am: витрины супермаркетов Армении, настоящие армянские и русские названия;
 * - Национальный каталог товаров Казахстана: государственный, 36 млн карточек, названия на русском;
 * - barcode.tn3w.dev: 138 млн товаров со всего мира (ODbL 1.0), собранных из открытых источников.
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
  ask: (barcode: string, fetchImpl: Fetch) => Promise<OpenProduct | null>;
}

const health = shared("barcode-online", () => new Map<string, { fails: number; until: number }>());
const asking = shared("barcode-asking", () => new Map<string, Promise<OpenProduct | null>>());

async function json(url: string, fetchImpl: Fetch, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetchImpl(url, { headers: { "user-agent": AGENT, accept: "application/json", ...headers }, signal: AbortSignal.timeout(WAIT_MS), redirect: "error" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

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
  filters?: Array<{ name?: unknown; data?: Array<{ value?: unknown }> }>;
  variants?: Array<{ ean?: unknown }>;
}

/**
 * Скопировать витрину целиком нельзя без согласия buy.am (закон Армении об авторском праве, ст. 59), а узнать об одном
 * товаре можно (ст. 60). Поэтому спрашиваем только код, который магазин сейчас держит в руках, и не больше DAY_LIMIT в сутки.
 */
const DAY_LIMIT = 3_000;
const spent = shared("barcode-shelf-day", () => ({ day: "", asks: 0 }));
const BRAND = /^(բրենդ|бренд|brand)$/i;
/** «ООО "Sandora"» → «Sandora»: в карточке нужна марка, а не форма компании. */
const COMPANY = /(^|\s)(ооо|оао|зао|ао|пао|тоо|чп|ип|сп|ltd|llc|inc|gmbh|սպը|փբը|բբը|օօօ)\.?(?=\s|$)/giu;

const shelf: Catalog = {
  name: "buy.am",
  async ask(barcode, fetchImpl) {
    const day = new Date().toISOString().slice(0, 10);
    if (spent.day !== day) Object.assign(spent, { day, asks: 0 });
    if (spent.asks >= DAY_LIMIT) return null;
    spent.asks += 1;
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
    const inRussian = [...russian].sort((a, b) => Number(b.id === best.item.id) - Number(a.id === best.item.id)).map((item) => shelfName(text(item.name)));
    const brandOf = (item: ShelfItem) => cleanBrand(text(item.filters?.find((filter) => BRAND.test(text(filter.name)))?.data?.[0]?.value).replace(/["«»]/g, " ").replace(COMPANY, " "));
    const brand = [best.item, ...armenian].map(brandOf).find(Boolean) ?? "";
    return { barcode, name: inRussian.find((name) => /[а-яё]/i.test(name)) ?? best.name, nameHy: best.name, brand, category: "", atgCode: "", source: "buy_am" };
  },
};

const CATALOGS: readonly Catalog[] = [shelf, registry, world];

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

async function askAll(barcode: string, fetchImpl: Fetch, catalogs: readonly Catalog[]): Promise<OpenProduct | null> {
  const answers = await Promise.all(catalogs.map((catalog) => askCatalog(catalog, barcode, fetchImpl)));
  const found = answers
    .filter((answer): answer is OpenProduct => Boolean(answer))
    .sort((a, b) => Number(Boolean(b.nameHy)) - Number(Boolean(a.nameHy)) || nameScore(b.name) - nameScore(a.name));
  const best = found[0] ? { ...found[0], brand: found.find((item) => item.brand)?.brand ?? "" } : null;
  remember(barcode, best, answers.every((answer) => answer !== undefined));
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
  if (known !== undefined) {
    noteAsk(code);
    return known;
  }
  // два сотрудника сканируют один и тот же новый товар: каталоги спрашиваем один раз
  const running = asking.get(code);
  if (running) return running;
  const request = askAll(code, fetchImpl, catalogs).finally(() => asking.delete(code));
  asking.set(code, request);
  return request;
}
