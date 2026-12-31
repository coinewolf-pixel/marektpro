import { calmCase, cleanBrand, cleanName, nameScore, registryName } from "@marketpro/shared";
import type { OpenProduct } from "./open-catalog";
import { noteAsk, recall, remember } from "./barcode-journal";
import { shared } from "./shared-state";

/**
 * Штрихкод, которого нет ни у магазинов, ни в скачанной базе, сервер спрашивает у двух открытых каталогов:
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

async function json(url: string, fetchImpl: Fetch): Promise<unknown> {
  const res = await fetchImpl(url, { headers: { "user-agent": AGENT, accept: "application/json" }, signal: AbortSignal.timeout(WAIT_MS), redirect: "error" });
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

const CATALOGS: readonly Catalog[] = [registry, world];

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

async function askAll(barcode: string, fetchImpl: Fetch): Promise<OpenProduct | null> {
  const answers = await Promise.all(CATALOGS.map((catalog) => askCatalog(catalog, barcode, fetchImpl)));
  const found = answers.filter((answer): answer is OpenProduct => Boolean(answer)).sort((a, b) => nameScore(b.name) - nameScore(a.name));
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
export async function lookupOnline(barcode: string, fetchImpl: Fetch = fetch): Promise<OpenProduct | null> {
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
  const request = askAll(code, fetchImpl).finally(() => asking.delete(code));
  asking.set(code, request);
  return request;
}
