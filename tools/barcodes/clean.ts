/**
 * Правила, по которым открытые списки штрихкодов превращаются в карточки товаров.
 * Здесь только чистка чужого текста: ничего не додумывается, спорное отбрасывается.
 */

export { calmCase, cleanBrand, cleanName, nameScore, withQuantity } from "../../packages/shared/src/product-name.ts";
import { calmCase } from "../../packages/shared/src/product-name.ts";

const CONTROL_LENGTHS = new Set([8, 12, 13, 14]);

/** Число GTIN из напечатанных цифр: 012345678905 и 0012345678905 это один и тот же товар. null, если код с ошибкой. */
export function gtinNumber(code: string): number | null {
  const digits = code.trim();
  if (!/^\d+$/.test(digits) || !CONTROL_LENGTHS.has(digits.length)) return null;
  const full = digits.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i += 1) sum += (full.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
  if ((10 - (sum % 10)) % 10 !== full.charCodeAt(13) - 48) return null;
  return Number(full);
}

/** Коды, которые магазины печатают сами (весы, внутренние), купоны и книги: у разных магазинов под ними разный товар. */
export function isSharedCode(code: string): boolean {
  const digits = code.trim();
  if (digits.length === 8) return !/^[02]/.test(digits);
  const ean = digits.padStart(13, "0").slice(-13);
  if (/^0[245]/.test(ean) || ean.startsWith("2")) return false;
  // 1234567… и 7654321… продавцы вписывают вместо настоящего кода
  return !/^(97[789]|98|99|1234567|7654321)/.test(ean);
}

const DROP_ROOT = /^(медиа|adult|книги|полиграфия\/(книги|периодика))/i;
const NO_CATEGORY = /неклассифиц|^default$|^разное$/i;

export interface CleanCategory {
  /** Последний, самый точный раздел. */
  leaf: string;
  /** Товар не для магазина: книги, диски, товары для взрослых. */
  drop: boolean;
}

export function cleanCategory(path: string): CleanCategory {
  const parts = path.replace(/ \(folder\)/g, "").split("/").map((p) => p.trim()).filter(Boolean);
  const drop = DROP_ROOT.test(parts.join("/")) || parts.some((p) => /^(книги|sex-shop|периодические издания)$/i.test(p));
  const leaf = (parts.at(-1) ?? "").replace(/ в (Санкт-Петербурге|Москве)$/i, "").trim();
  return { leaf: NO_CATEGORY.test(path) || leaf.length > 60 ? "" : leaf, drop };
}

const NAME_CATEGORY: [RegExp, string][] = [
  [/^сигареты\s/i, "Сигареты"],
  [/^сигариллы\s/i, "Сигариллы"],
  [/^сигары\s/i, "Сигары"],
  [/^водка\s/i, "Водка"],
  [/^коньяк\s/i, "Коньяк"],
  [/^виски\s/i, "Виски"],
  [/^текила\s/i, "Текила"],
  [/^лик[её]р\s/i, "Ликер"],
  [/^пиво\s/i, "Пиво"],
  [/^вино\s/i, "Вино"],
];
const NO_ALCOHOL = /б\/?а(?![а-яё])|безалк|bezalk|alcohol[- ]?free|non[- ]?alc|de-?alc|(^|[^\d.,])0([.,]0+)?\s?%/i;
const TOBACCO_EXTRA = /электрон|пепельниц|зажигалк|портсигар|для сигарет/i;

/** Раздел не указан, но название начинается с самого товара: «Сигареты …», «Коньяк …». */
export function categoryFromName(name: string): string {
  const found = NAME_CATEGORY.find(([start]) => start.test(name))?.[1] ?? "";
  return NO_ALCOHOL.test(name) || TOBACCO_EXTRA.test(name) ? "" : found;
}

const SERBIAN_DRINKS: [RegExp, string][] = [
  [/^pivo\s/i, "Пиво"],
  [/^vino\s/i, "Вино"],
  [/^(vodka|votka)\s/i, "Водка"],
  [/^(viski|whiske?y)\s/i, "Виски"],
  [/^(konjak|cognac)\s/i, "Коньяк"],
  [/^rum\s/i, "Ром"],
  [/^(gin|džin|dzin)\s/i, "Джин"],
  [/^(tekila|tequila)\s/i, "Текила"],
  [/^liker\s/i, "Ликер"],
  [/^vermut\s/i, "Вермут"],
];

/** Разделы сербских прайсов слишком общие; точный виден только у напитков, где название начинается с вида. */
export function serbianCategory(section: string, name: string): string {
  if (!/^(alkoholna pića|алкохолна пића)$/i.test(section.trim()) || NO_ALCOHOL.test(name)) return "";
  return SERBIAN_DRINKS.find(([start]) => start.test(name))?.[1] ?? "";
}

const NOT_A_SERBIAN_BRAND = /\bd\.?\s?o\.?\s?o\b|\bgmbh\b|\bnije\b|\bnema\b|\bno brand\b|^brend$|nepoznat|ostalo|uvoz|proizvo|drogerija|voće|kompan|trgovin/i;

/** Вместо марки в прайсах часто стоит поставщик. Верим ей, только если она есть в названии или уже известна базе. */
export function serbianBrand(brand: string, name: string, known: (brand: string) => boolean): string {
  const text = brand.trim();
  if (text.length < 3 || NOT_A_SERBIAN_BRAND.test(text)) return "";
  return name.toLowerCase().includes(text.toLowerCase()) || known(text) ? calmCase(text) : "";
}

const LIQUOR_CATEGORY: [RegExp, string][] = [
  [/De-Alcoholized|Cooler|Cocktail|Cider|Sake|Asian|Ethyl/i, ""],
  [/Vermouth/i, "Вермут"],
  [/Liqueur/i, "Ликер"],
  [/Champagne|Sparkling|Prosecco/i, "Вино игристое"],
  [/Whiske?y/i, "Виски"],
  [/Vodka/i, "Водка"],
  [/Tequila/i, "Текила"],
  [/Rum$/i, "Ром"],
  [/Gin$/i, "Джин"],
  [/^Cognac/i, "Коньяк"],
  [/Beer/i, "Пиво"],
  [/Wine/i, "Вино"],
];

export function liquorCategory(section: string): string {
  return LIQUOR_CATEGORY.find(([word]) => word.test(section))?.[1] ?? "";
}
