/**
 * Правила, по которым открытые списки штрихкодов превращаются в карточки товаров.
 * Здесь только чистка чужого текста: ничего не додумывается, спорное отбрасывается.
 */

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
  return !/^(97[789]|98|99)/.test(ean);
}

const ENTITIES: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " " };
const CYRILLIC = /[а-яё]/i;
const ARMENIAN = /[ա-և]/i;
const LETTER = /\p{L}/u;

const RU_UNITS: Record<string, string> = { ml: "мл", l: "л", g: "г", kg: "кг", mg: "мг", cm: "см", mm: "мм" };

function decode(text: string): string {
  return text.replace(/&(quot|amp|apos|lt|gt|nbsp|#39);/g, (m) => ENTITIES[m] ?? m);
}

function years(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 14) return "лет";
  if (n % 10 === 1) return "год";
  return n % 10 >= 2 && n % 10 <= 4 ? "года" : "лет";
}

/** Название так, как его можно показать на кассе и напечатать в чеке. Пустая строка, если названия по сути нет. */
export function cleanName(raw: string): string {
  let text = decode(raw).replace(/[\u0000-\u001f\u200b-\u200f\ufeff]/g, " ").trim();
  if (text.startsWith('"') && text.endsWith('"') && text.includes('""')) text = text.slice(1, -1);
  text = text
    .replace(/""/g, '"')
    .replace(/\s*#\d*\s*$/g, "")
    .replace(/\s*ш\/к\s*\d*\s*$/i, "")
    .replace(/(\d)\s*x\s+(\d)/gi, "$1x$2")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.;:!*\-/]+|[\s,;:\-/]+$/g, "")
    .trim();
  if (CYRILLIC.test(text)) {
    text = text.replace(/(\d)\s?(ml|l|g|kg|mg|cm|mm)(?![\p{L}\d])/giu, (_, n: string, u: string) => `${n} ${RU_UNITS[u.toLowerCase()]}`);
    text = text.replace(/(\d+)\s?yr\b/gi, (_, n: string) => `${n} ${years(Number(n))}`);
  }
  // название, которое в магазине Армении никто не прочтёт (арабское, бенгальское, китайское), хуже пустого
  if ((text.match(/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Armenian}]/gu) ?? []).length < 3) return "";
  if (text.length > 120) text = text.slice(0, 121).replace(/\s+\S*$/, "");
  return text.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}

const NOT_A_BRAND = /^(без бренда|нет( бренда)?|no ?name|noname|unbranded|unknown|none|n\/?a|other|прочие|разное|россия|китай|украина|турция|германия|италия|польша|беларусь|франция|индия|xxx|default)$/i;

/** Марка без приписок в скобках и служебных слов. */
export function cleanBrand(raw: string): string {
  let text = decode(raw).split(",")[0]!.replace(/\(.*$/, "").replace(/\/\p{L}{4,}.*$/u, "").replace(/""/g, '"').replace(/["«»]/g, "").replace(/\s+/g, " ").trim();
  // в Open Food Facts марка бывает записана адресом: «red-bull»
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(text)) text = text.replace(/-/g, " ");
  if (!LETTER.test(text) || text.length < 2 || text.length > 40 || NOT_A_BRAND.test(text)) return "";
  return /^\p{Ll}/u.test(text) ? text.replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase()) : text;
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

/** Насколько название удобно продавцу: на своём языке, без сокращений транслитом, с весом или объёмом. */
export function nameScore(name: string, raw = name): number {
  let score = 0;
  if (ARMENIAN.test(name)) score += 7;
  else if (CYRILLIC.test(name)) score += 6;
  if (/#\d*\s*$/.test(raw)) score -= 3;
  if (/\d\s?(мл|л|г|кг|шт|ml|l|g|kg|cl|լ|մլ|գ|կգ)(?!\p{L})/iu.test(name)) score += 2;
  if (name.length >= 10 && name.length <= 80) score += 1;
  if (name === name.toUpperCase()) score -= 1;
  return score;
}

/** В Open Food Facts вес указан отдельно: дописываем, если его нет в названии. */
export function withQuantity(name: string, quantity: string): string {
  const clean = decode(quantity).replace(/\s+/g, " ").trim();
  if (!/^\d+([.,]\d+)?\s?(мл|л|г|кг|шт|ml|l|g|kg|cl|լ|մլ|գ|կգ)\.?$/iu.test(clean)) return name;
  const digits = clean.match(/^\d+([.,]\d+)?/)![0];
  return new RegExp(`(^|[^\\d.,])${digits.replace(/[.,]/, "[.,]")}(?!\\d)`).test(name) ? name : `${name} ${clean}`;
}
