import { isInternalBarcode } from "./barcode.js";
import { isMeasured } from "./weigh.js";

/**
 * Категории товаров для кассы. Берутся из кода ԱՏԳ, поэтому магазину ничего заполнять не нужно.
 * Четыре цифры важнее двух: сушёная фасоль 0713 лежит у круп, а не у овощей, базилик 1211 у зелени.
 * Порядок задаёт первые цифры кодов: у овощей 101, 102…, у фруктов 201…, у десятой категории 1001…
 * Поэтому новые категории только дописываются в конец. На экране порядок другой: SECTIONS.
 */
export const TILL_GROUPS = [
  { id: "veg", hy: "Բանջարեղեն և կանաչի", ru: "Овощи и зелень", codes: ["07", "1211"] },
  { id: "fruit", hy: "Մրգեր և ընկույզ", ru: "Фрукты и орехи", codes: ["08", "1202", "1206", "2008"] },
  { id: "bread", hy: "Հաց և թխվածք", ru: "Хлеб и выпечка", codes: ["1905"] },
  { id: "milk", hy: "Կաթնամթերք և ձու", ru: "Молочное и яйца", codes: ["04"] },
  { id: "meat", hy: "Միս և երշիկեղեն", ru: "Мясо и колбасы", codes: ["02", "1601", "1602"] },
  { id: "fish", hy: "Ձուկ", ru: "Рыба", codes: ["03", "16"] },
  { id: "grocery", hy: "Նպարեղեն", ru: "Бакалея", codes: ["0409", "0713", "09", "10", "11", "12", "13", "14", "15", "17", "19", "20", "21", "2209", "2501", "2836", "3503"] },
  { id: "drinks", hy: "Ջուր, հյութ, ըմպելիք", ru: "Вода, соки, напитки", codes: ["2009", "22"] },
  { id: "home", hy: "Տան համար", ru: "Для дома", codes: ["2711", "3406", "36", "39", "4402", "4421", "46", "48", "5701", "5702", "5703", "63", "66", "67", "69", "70", "7321", "7324", "76", "8213", "8214", "8306", "94"] },
  { id: "care", hy: "Հիգիենա և կոսմետիկա", ru: "Гигиена и косметика", codes: ["33", "34", "4014", "4015", "4818", "8212", "9603", "9605", "9615", "9616", "9619"] },
  { id: "tobacco", hy: "Ծխախոտ", ru: "Табак", codes: ["24", "8543", "9613", "9614"] },
  { id: "pets", hy: "Կենդանիներ և ծաղիկներ", ru: "Животные и цветы", codes: ["01", "05", "06", "23", "31", "4201", "6702"] },
  { id: "clothes", hy: "Հագուստ և կոշիկ", ru: "Одежда и обувь", codes: ["41", "42", "43", "50", "51", "52", "53", "54", "55", "56", "57", "58", "59", "60", "61", "62", "64", "65", "9606", "9607"] },
  { id: "tech", hy: "Տեխնիկա", ru: "Техника", codes: ["84", "85", "90", "91", "9405"] },
  { id: "build", hy: "Շինանյութ և գործիք", ru: "Стройка и инструмент", codes: ["25", "26", "28", "29", "32", "35", "38", "3917", "3918", "3922", "3925", "40", "44", "45", "47", "4814", "5607", "68", "6904", "6907", "6910", "72", "73", "74", "75", "78", "79", "80", "81", "82", "83", "8481", "8535", "8536", "8538", "8544", "9406"] },
  { id: "auto", hy: "Ավտոմեքենայի համար", ru: "Для автомобиля", codes: ["27", "3403", "3819", "3820", "4010", "4011", "4012", "4013", "8409", "8421", "8507", "8511", "8512", "86", "87", "88", "89"] },
  { id: "office", hy: "Գրենական և խաղալիք", ru: "Канцтовары и игрушки", codes: ["3213", "3215", "3407", "37", "3926", "4802", "4817", "4820", "4821", "49", "8304", "8305", "92", "95", "96", "97"] },
  { id: "jewelry", hy: "Զարդեր", ru: "Украшения", codes: ["71", "9101", "9102"] },
  { id: "service", hy: "Ծառայություններ", ru: "Услуги", codes: [] },
  { id: "other", hy: "Այլ", ru: "Другое", codes: [] },
  { id: "sweets", hy: "Քաղցրավենիք և պաղպաղակ", ru: "Сладости и мороженое", codes: ["1704", "18", "2105"] },
  { id: "tea", hy: "Թեյ և սուրճ", ru: "Чай и кофе", codes: ["0901", "0902", "0903", "2101"] },
  { id: "alcohol", hy: "Ալկոհոլ", ru: "Алкоголь", codes: ["2203", "2204", "2205", "2206", "2207", "2208"] },
  { id: "pharmacy", hy: "Դեղատուն", ru: "Аптека", codes: ["30", "3822", "9018", "9019", "9021", "9025"] },
  { id: "chem", hy: "Կենցաղային քիմիա", ru: "Бытовая химия", codes: ["2828", "3402", "3405", "3808", "3809"] },
  { id: "dishes", hy: "Սպասք", ru: "Посуда", codes: ["3924", "4419", "6911", "6912", "7013", "7323", "7418", "7615", "8211", "8215", "9617"] },
] as const;

export type TillGroup = (typeof TILL_GROUPS)[number];
export type TillGroupId = TillGroup["id"];

const groupByPrefix = new Map<string, TillGroup>(TILL_GROUPS.flatMap((group) => group.codes.map((code): [string, TillGroup] => [code, group])));
const byId = new Map<string, TillGroup>(TILL_GROUPS.map((group) => [group.id, group]));

/** Категория товара по его коду ԱՏԳ (4 цифры) или коду услуги (NN.NN). */
export function tillGroup(adgCode: string): TillGroup {
  const code = adgCode.trim();
  if (/^\d{2}\.\d{2}$/.test(code)) return byId.get("service")!;
  return groupByPrefix.get(code.slice(0, 4)) ?? groupByPrefix.get(code.slice(0, 2)) ?? byId.get("other")!;
}

const ON_SCREEN: readonly TillGroupId[] = [
  "veg", "fruit", "bread", "milk", "meat", "fish", "grocery", "sweets", "tea", "drinks", "alcohol", "tobacco", "care", "pharmacy", "chem", "dishes", "home",
  "pets", "clothes", "jewelry", "tech", "build", "auto", "office", "service", "other",
];

/** Разделы магазина в том порядке, в каком их ищут глазами: еда, напитки, гигиена, дом, остальное. */
export const SECTIONS: readonly TillGroup[] = ON_SCREEN.map((id) => byId.get(id)!);

export const tillGroupName = (group: TillGroup, locale: "hy" | "ru"): string => (locale === "hy" ? group.hy : group.ru);

export interface CodedProduct {
  id: string;
  adgCode: string;
  nameHy: string;
  unit: string;
  barcodes: readonly string[];
  tillCode?: string | null;
  weightPlu?: string | null;
}

/** Код на кассе: до 5 цифр без нулей впереди. Штрихкод им быть не может. */
export function cleanTillCode(raw: unknown): string | null {
  const digits = String(raw ?? "").trim().replace(/^0+/, "");
  return /^\d{1,5}$/.test(digits) ? digits : null;
}

/** Свой код товара, а если его нет, номер на весах: кассир знает товар по нему. */
export const tillCodeOf = (product: Pick<CodedProduct, "tillCode" | "weightPlu">): string | null => cleanTillCode(product.tillCode) ?? cleanTillCode(product.weightPlu);

/** Товар нельзя просто отсканировать: нет штрихкода, есть только свой, или его отвешивают. */
export const needsTillCode = (product: Pick<CodedProduct, "unit" | "barcodes">): boolean => isMeasured(product.unit) || product.barcodes.every(isInternalBarcode);

/** То же, что cleanTillCode(raw) === code, но без разбора каждой карточки: поиск идёт по всему магазину на каждую цифру. */
const sameCode = (raw: string | null | undefined, code: string): boolean => Boolean(raw) && (raw === code || (raw!.length > code.length && cleanTillCode(raw) === code));

/** Товары, у которых этот код. Больше одного бывает, когда номер на весах совпал с чужим кодом: тогда выбирает кассир. */
export function findByTillCode<T extends Pick<CodedProduct, "tillCode" | "weightPlu">>(raw: string, products: readonly T[]): T[] {
  const code = /^\d{1,5}$/.test(raw.trim()) ? cleanTillCode(raw) : null;
  if (!code) return [];
  return products.filter((p) => sameCode(p.tillCode, code) || sameCode(p.weightPlu, code));
}

type FoundProduct = Pick<CodedProduct, "tillCode" | "weightPlu" | "nameHy" | "barcodes"> & { sku: string; nameRu: string; brand?: string };

const texts = new WeakMap<object, { of: unknown[]; text: string }>();

/** Всё, по чему ищут товар, одной строкой. Считается один раз на карточку, пока в ней ничего не изменили. */
function searchText(p: FoundProduct): string {
  const of = [p.tillCode, p.weightPlu, p.sku, p.nameHy, p.nameRu, p.brand, p.barcodes];
  const known = texts.get(p);
  if (known && of.every((value, i) => value === known.of[i])) return known.text;
  const text = `${p.tillCode ?? ""} ${p.weightPlu ?? ""} ${p.sku} ${p.nameHy} ${p.nameRu} ${p.brand ?? ""} ${p.barcodes.join(" ")}`.toLowerCase();
  texts.set(p, { of, text });
  return text;
}

/** Плитки под строкой поиска: сначала товар с таким кодом, потом все, где встречается набранное. */
export function searchGoods<T extends FoundProduct>(text: string, products: readonly T[]): T[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return [...products];
  const exact = findByTillCode(needle, products);
  return [...exact, ...products.filter((p) => searchText(p).includes(needle) && !exact.includes(p))];
}

/**
 * Кассир набрал код или название и нажал Enter. Один ответ идёт в чек, из нескольких выбирает кассир.
 * Число обязано совпасть целиком: по части кода в чек попал бы чужой товар.
 */
export function findTyped<T extends FoundProduct>(text: string, products: readonly T[]): T[] {
  const needle = text.trim().toLowerCase();
  if (!needle) return [];
  const byCode = findByTillCode(needle, products);
  if (byCode.length > 0) return byCode;
  const bySku = products.filter((p) => p.sku.toLowerCase() === needle);
  if (bySku.length > 0) return bySku;
  if (/^\d+$/.test(needle)) return [];
  const named = products.filter((p) => p.nameHy.toLowerCase() === needle || p.nameRu.toLowerCase() === needle);
  return named.length > 0 ? named : searchGoods(needle, products);
}

/** Следующий свободный код в категории товара. */
export function nextTillCode(adgCode: string, taken: ReadonlySet<string>): string {
  const place = (TILL_GROUPS as readonly TillGroup[]).indexOf(tillGroup(adgCode)) + 1;
  for (let n = 1; n <= 99; n += 1) if (!taken.has(String(place * 100 + n))) return String(place * 100 + n);
  // в категории больше 99 товаров без штрихкода
  for (let n = 20_001; n <= 99_999; n += 1) if (!taken.has(String(n))) return String(n);
  throw new Error("no free till code");
}

/** Коды товарам, которым они нужны и у которых их нет. Занятые и вписанные вручную не меняются. */
export function assignTillCodes(products: readonly CodedProduct[], taken: ReadonlySet<string> = new Set()): Map<string, string> {
  const used = new Set(taken);
  for (const product of products) for (const code of [cleanTillCode(product.tillCode), cleanTillCode(product.weightPlu)]) if (code) used.add(code);
  const given = new Map<string, string>();
  const waiting = products.filter((p) => !tillCodeOf(p) && needsTillCode(p));
  for (const product of [...waiting].sort((a, b) => a.adgCode.localeCompare(b.adgCode) || a.nameHy.localeCompare(b.nameHy, "hy"))) {
    const code = nextTillCode(product.adgCode, used);
    used.add(code);
    given.set(product.id, code);
  }
  return given;
}

export interface TillGroupGoods<T> {
  group: TillGroup;
  goods: T[];
}

/** «Список кодов»: товары без штрихкода и все, у кого есть код, по категориям и по порядку номеров. */
export function tillCodeList<T extends CodedProduct>(products: readonly T[]): Array<TillGroupGoods<T>> {
  const groups = new Map<string, T[]>();
  for (const product of products) {
    if (!tillCodeOf(product) && !needsTillCode(product)) continue;
    const { id } = tillGroup(product.adgCode);
    groups.set(id, [...(groups.get(id) ?? []), product]);
  }
  const order = (p: T) => Number(tillCodeOf(p) ?? Number.MAX_SAFE_INTEGER);
  return SECTIONS.flatMap((group) => {
    const goods = groups.get(group.id);
    return goods ? [{ group, goods: goods.sort((a, b) => order(a) - order(b) || a.nameHy.localeCompare(b.nameHy, "hy")) }] : [];
  });
}
