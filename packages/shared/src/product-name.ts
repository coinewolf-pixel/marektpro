/**
 * Чистка названий и марок из чужих списков. Ничего не додумывается: убирается только то, что к товару не относится.
 * Работает и при сборке базы штрихкодов, и на сайте, когда товар находится во внешнем каталоге.
 */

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
    // упаковка для склада и чужие номера: «(6шт в упак) 4850013000711», «200 мл 644482», «0,93л с/б 1/12»
    .replace(/(^|\s)\d{12,14}(?=\s|$)/g, " ")
    .replace(/\(\s*\d+\s?шт[^)]*\)/gi, " ")
    .replace(/\s\d+\s?шт\.?\s?(\/|в\s)\s?(уп|кор|бл|ящ)[\p{L}.]*/giu, " ")
    .replace(/\s1\/\d{1,3}\s*$/g, "")
    .replace(/\s*\/\s*(Армения|Россия|Украина|Беларусь|Турция|Грузия|Польша|Германия|Италия|Франция|Испания|Китай|Иран)\/?\s*$/i, "")
    .replace(/(\p{L}\.?|\))\s\d{5,9}\s*$/u, "$1")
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
  // «lay-s» и «Lay S» это Lay's
  text = text.replace(/^(\p{L}{3,}) s$/iu, "$1's");
  if (!LETTER.test(text) || text.length < 2 || text.length > 40 || NOT_A_BRAND.test(text)) return "";
  return /^\p{Ll}/u.test(text) ? text.replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase()) : text;
}

/** Название с витрины магазина: «Պաղպաղակ «Ֆիննի» վանիլային 80գր» → «Պաղպաղակ Ֆիննի վանիլային 80 գ». */
export function shelfName(raw: string): string {
  return cleanName(
    decode(raw)
      .replace(/["«»“”„]|'{2,}|[՝`]/g, " ")
      .replace(/\s+,/g, ",")
      .replace(/([xх])г(?=\d)/giu, "$1")
      .replace(/(\d)\s?(?:գր|gr|гр)\.?(?!\p{L})/giu, (match, digit: string) => `${digit} ${/գ/i.test(match) ? "գ" : "г"}`)
      .replace(/(\d)\s?(կգ|մլ|լ|գ|հատ|սմ|кг|мл|л|г|шт|см)(?:\.(?=\s|$))?(?!\p{L})/giu, (_, digit: string, unit: string) => `${digit} ${unit.toLowerCase()}`)
  );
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

const KEEP_UPPER = /^(xo|vs|vsop|ipa|spf|uv|uht|led|usb|bbq|ph|bb|cc|ii|iii|iv|vi|vii|viii|ix|xl|xxl|dha|nyx|lg|jbl|wd)$/i;
const SMALL_WORDS = /^(za|od|sa|na|bez|do|iz|po|de|du|des|et|la|le|di|del|of|the|and|with|in|for|by|ml|gr|kg|cm|mm|kom|oz|fl|lb)$/i;

/** «MARLBORO RED» → «Marlboro Red»: прайсы и каталоги часто набраны одними заглавными, в чеке так читать тяжело. */
export function calmCase(text: string): string {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < 4 || (text.match(/\p{Lu}/gu) ?? []).length / letters < 0.7) return text;
  return text.replace(/\p{L}[\p{L}'’]*/gu, (word: string, at: number) => {
    const afterDigit = /\d/.test(text[at - 1] ?? "");
    if (!afterDigit && KEEP_UPPER.test(word)) return word.toUpperCase();
    if (afterDigit || (at > 0 && (word.length === 1 || SMALL_WORDS.test(word)))) return word.toLowerCase();
    return word[0]!.toUpperCase() + word.slice(1).toLowerCase();
  });
}

const MEASURE = /\d\s?(мл|л|г|гр|кг|шт|%|м|см)(?!\p{L})/iu;
/** Как упаковано: «с.б» стеклянная бутылка, «д.п» дой-пак, «кбл», «стак». Покупателю в чеке это ни к чему. */
const PACKING = /^((с|п|д|т|в|м|к|ж|фл|гр|ст|пл)[./](б|п|у|к|уп|б-ка)\.?|стак|кбл|кор|фл|пак|бут|пэт|а)$/i;
const COUNTRY_TAIL = /[\s,/]+(казахстан|рк|россия|рф|армения|украина|беларусь|турция|грузия|польша|германия|италия|китай|иран)[\s./]*$/i;

/**
 * Карточка часто записана дважды: «МЫЛО ODA ОБЛЕПИХА 65ГР ФЛ.П мыло ода облеп». Строчный повтор отрезается,
 * но только если в первой части уже есть вес: иначе после неё идёт не повтор, а продолжение.
 */
function firstRecord(text: string): string {
  const words = text.split(/\s+/);
  const repeat = words.findIndex((word, at) => at >= 3 && /^(\d+([.,]\d+)?)?[a-zа-яё]{2,}/.test(word) && !/^\d+([.,]\d+)?(мл|л|гр?|кг|шт|мм|см)$/.test(word));
  if (repeat < 0) return text;
  const head = words.slice(0, repeat);
  const letters = (head.join("").match(/\p{L}/gu) ?? []).length;
  const upper = (head.join("").match(/\p{Lu}/gu) ?? []).length;
  return upper / letters > 0.8 && MEASURE.test(head.join(" ")) ? head.join(" ") : text;
}

/**
 * Название из государственного каталога: всё заглавными, вес без запятой («0 93Л», «4 7%»), единицы кто как написал.
 * Русские слова становятся строчными, латинские остаются марками: «СОК YAN АПЕЛЬСИН 0 93Л С.Б» → «Сок Yan апельсин 0.93 л».
 */
export function registryName(raw: string): string {
  let text = firstRecord(raw.replace(/\s+/g, " ").trim())
    .replace(/\s1\/\d{1,3}$/, "")
    .replace(COUNTRY_TAIL, "")
    // «900МЛ Д.П 900мл»: вес второй раз, уже после упаковки
    .replace(/(\d\s?(?:мл|л|г|гр|кг|шт))\s+\S{1,2}[./]\S{1,3}\s+[\d.,]+\s?(?:мл|л|г|гр|кг|шт)\d*$/iu, "$1");
  const words = text.split(" ");
  while (words.length > 2 && PACKING.test(words.at(-1)!)) words.pop();
  text = words
    .join(" ")
    .replace(/(^|\s)(\d{1,2}) (\d{1,3})\s?(?=(л|кг|%)(?!\p{L}))/giu, "$1$2.$3")
    .replace(/(\d)\s?гр?(?!\p{L})/giu, "$1 г")
    .replace(/(\d)\s?(кг|мл|л|шт)(?!\p{L})/giu, (_, n: string, unit: string) => `${n} ${unit.toLowerCase()}`);
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters > 3 && (text.match(/\p{Lu}/gu) ?? []).length / letters > 0.6) {
    text = text.replace(/[а-яё]+/giu, (word) => word.toLowerCase()).replace(/[a-z][a-z'’]*/giu, (word) => (word.length > 3 ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : word));
  }
  return cleanName(text);
}
