import { cleanBrand, searchWords } from "@marketpro/shared";
import { doubtForName } from "./classifiers";
import { nowIso } from "./ids";
import { cardNames } from "./card-name";
import { brandInName, lookupOpenCatalog, type OpenProduct } from "./open-catalog";
import { mutateDb, readDb } from "./persistence";
import type { MasterCatalogItem } from "./types";

/**
 * Общую базу пополняют сами магазины, и ошибка одного уходила ко всем: сигареты с кодом корма для скота, товар без фирмы.
 * Здесь запись сверяется со своим же названием и с открытой базой, прежде чем её увидит другой магазин.
 */

type Known = Pick<MasterCatalogItem, "nameHy" | "nameRu" | "atgCode" | "brand">;

/**
 * Код меняем сами, только когда это подтверждают двое: раздел открытой базы или названия на обоих языках.
 * По одному названию код остаётся, а карточка товара предложит другой.
 */
export function checkedCode(code: string, nameHy: string, nameRu: string, openCode = ""): string {
  const doubt = doubtForName(code, nameHy, nameRu);
  if (!doubt) return code;
  if (openCode) return openCode;
  if (nameHy.trim().toLowerCase() === nameRu.trim().toLowerCase()) return code;
  const [hy, ru] = [doubtForName(code, nameHy), doubtForName(code, nameRu)];
  return hy && ru && hy.code.slice(0, 2) === ru.code.slice(0, 2) ? doubt.code : code;
}

/** «Ծխախոտ» или «Сигареты»: по такому названию на полке товар не найти. */
export const vague = (name: string) => searchWords(name).length < 2 && !/\d/.test(name);

/**
 * Запись магазина, дополненная всем, что о штрихкоде известно ещё. Осмысленное название магазина не меняется,
 * но русское название в армянском поле другому магазину отдаём по-армянски.
 */
export function completed<T extends Known>(item: T, barcode: string, open: OpenProduct | null): T {
  const brand = item.brand?.trim() || cleanBrand(open?.brand ?? "") || brandInName(item.nameRu, barcode) || brandInName(item.nameHy, barcode);
  const { nameHy, nameRu } = item;
  const known = open !== null && !vague(open.name);
  const russian = /[а-яё]/i.test(nameHy);
  // готовое армянское название магазина Армении лучше перевода
  if (open?.nameHy && (russian || vague(nameHy))) return { ...item, brand, atgCode: checkedCode(item.atgCode, nameHy, nameRu, open.atgCode), nameRu: known && (russian || vague(nameRu)) ? open.name : nameRu, nameHy: open.nameHy };
  const clearer = russian ? open?.name : open?.brand && `${nameHy} ${open.brand}`;
  const atgCode = checkedCode(item.atgCode, nameHy, nameRu, open?.atgCode);
  return {
    ...item,
    brand,
    atgCode,
    nameRu: known && vague(nameRu) ? open.name : nameRu,
    nameHy: cardNames((known && vague(nameHy) && clearer) || nameHy, brand, atgCode, open?.category).nameHy,
  };
}

/** Фирма товара по его штрихкоду: из общей базы, из открытой или из названия. */
export function knownBrand(shared: readonly MasterCatalogItem[], barcodes: readonly string[], ...names: string[]): string {
  for (const barcode of barcodes) {
    const brand = shared.find((item) => item.barcode === barcode)?.brand?.trim() || lookupOpenCatalog(barcode)?.brand;
    if (brand) return brand;
  }
  if (barcodes.length === 0) return "";
  for (const name of names) {
    const brand = brandInName(name, barcodes[0]);
    if (brand) return brand;
  }
  return "";
}

const PAUSE_EVERY = 40;

/** Исправляет то, что магазины сохранили раньше. Названия не трогает: их видит владелец платформы. */
export async function repairSharedCatalog(): Promise<number> {
  const { masterCatalog } = await readDb({ catalog: "all" });
  const better = new Map<string, Pick<MasterCatalogItem, "atgCode" | "brand">>();
  for (const [index, item] of masterCatalog.entries()) {
    if (!item.barcode) continue;
    const { atgCode, brand } = completed(item, item.barcode, lookupOpenCatalog(item.barcode));
    if (atgCode !== item.atgCode || (brand ?? "") !== (item.brand ?? "")) better.set(item.id, { atgCode, brand });
    // кассы и кабинет не ждут, пока база проверяется
    if (index % PAUSE_EVERY === 0) await new Promise((next) => setImmediate(next));
  }
  if (better.size === 0) return 0;
  return mutateDb({ catalog: "all" }, (db) => {
    const updatedAt = nowIso();
    let fixed = 0;
    for (const item of db.masterCatalog) {
      const values = better.get(item.id);
      if (!values) continue;
      Object.assign(item, values, { updatedAt });
      fixed += 1;
    }
    return fixed;
  });
}
