import { shared } from "./shared-state";
import { vague } from "./catalog-check";
import { listProducts, upsertProduct } from "./domain";
import { lookupBarcode } from "./master-catalog";
import type { Product } from "./types";

/**
 * Карточки, которые завели раньше, чем база узнала товар: русское название в армянском поле, «Ծխախոտ» без марки, пустая фирма.
 * Здесь только предложение: что владелец написал осмысленно, не меняется, а остальное он подтверждает сам.
 */
export interface ProductFill {
  id: string;
  nameHy?: string;
  nameRu?: string;
  brand?: string;
}

type Card = Pick<Product, "id" | "nameHy" | "nameRu" | "brand" | "barcodes" | "updatedAt">;

const isArmenian = (name: string) => /[ա-և]/i.test(name);
const isRussian = (name: string) => /[а-яё]/i.test(name);
const poorHy = (name: string) => !isArmenian(name) || vague(name);
const poorRu = (name: string) => !isRussian(name) || vague(name);

/** За один раз: остальное спросим при следующем открытии списка. */
const AT_ONCE = 300;
const IN_PARALLEL = 4;
const BUDGET_MS = 8_000;
const ASK_AGAIN_MS = 6 * 3_600_000;
const KEEP = 20_000;
/** Ответ по карточке не меняется, пока её не правили: каталоги и база второй раз не нужны. */
const answers = shared("product-fill", () => new Map<string, { at: number; fill: ProductFill | null }>());

/** Чем известное о штрихкоде дополняет карточку. null: дополнить нечем. */
export function fillFor(card: Card, known: { nameHy: string; nameRu: string; brand?: string }): ProductFill | null {
  const fill: ProductFill = { id: card.id };
  const nameHy = known.nameHy.trim();
  const nameRu = known.nameRu.trim();
  if (poorHy(card.nameHy) && !poorHy(nameHy) && nameHy !== card.nameHy) fill.nameHy = nameHy;
  if (poorRu(card.nameRu) && !poorRu(nameRu) && nameRu !== card.nameRu) fill.nameRu = nameRu;
  if (!card.brand?.trim() && known.brand?.trim()) fill.brand = known.brand.trim();
  return Object.keys(fill).length > 1 ? fill : null;
}

/** Предложения для всех карточек магазина, где чего-то не хватает. */
export async function productFills(storeId: string, lookup = lookupBarcode, now = Date.now()): Promise<ProductFill[]> {
  if (answers.size > KEEP) answers.clear();
  const key = (card: Card) => `${card.id}:${card.updatedAt}`;
  const poor = (await listProducts(storeId)).filter((card) => card.barcodes[0] && (poorHy(card.nameHy) || poorRu(card.nameRu) || !card.brand?.trim()));
  const fresh = (card: Card) => now - (answers.get(key(card))?.at ?? 0) < ASK_AGAIN_MS;
  const queue = poor.filter((card) => !fresh(card)).slice(0, AT_ONCE);
  const until = Date.now() + BUDGET_MS;
  const work = async () => {
    for (let card = queue.shift(); card && Date.now() < until; card = queue.shift()) {
      const known = await lookup(card.barcodes[0]!).catch(() => undefined);
      // каталог не ответил: спросим в следующий раз
      if (known !== undefined) answers.set(key(card), { at: now, fill: known && fillFor(card, known) });
    }
  };
  await Promise.all(Array.from({ length: IN_PARALLEL }, work));
  return poor.flatMap((card) => answers.get(key(card))?.fill ?? []);
}

/** Дополняет выбранные карточки. Цена, остаток, код ԱՏԳ и отдел не трогаются. */
export async function applyFills(storeId: string, ids: readonly string[], lookup = lookupBarcode): Promise<number> {
  const chosen = new Set(ids);
  const fills = (await productFills(storeId, lookup)).filter((fill) => chosen.has(fill.id));
  const cards = new Map((await listProducts(storeId)).map((card) => [card.id, card]));
  let done = 0;
  for (const { id, ...values } of fills) {
    const card = cards.get(id);
    if (!card) continue;
    const { sku, nameHy, nameRu, adgCode, dep, unit } = card;
    await upsertProduct(storeId, { id, sku, nameHy, nameRu, adgCode, dep, unit, ...values });
    done += 1;
  }
  return done;
}
