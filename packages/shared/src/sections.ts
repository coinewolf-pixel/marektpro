import { classifierMenu } from "./classifier-search.js";
import { SECTIONS, tillGroup, type TillGroup } from "./till-codes.js";

/**
 * Разделы товаров и склада: гигиена, продукты, автозапчасти… Каждый товар попадает в свой сам, по коду ԱՏԳ,
 * поэтому раскладывать ничего не нужно, а товар с неверным кодом сразу видно: он лежит не там.
 */

export interface SectionPick {
  /** Пусто: все разделы. */
  group: string;
  /** Код ԱՏԳ внутри раздела («Мыло» в гигиене). Пусто: весь раздел. */
  code: string;
}

export const ALL_SECTIONS: SectionPick = { group: "", code: "" };

export interface SectionKind {
  code: string;
  name: string;
  count: number;
}

export interface Section {
  group: TillGroup;
  count: number;
  kinds: SectionKind[];
}

type Sorted = { adgCode: string; nameHy: string; nameRu: string };
type Locale = "hy" | "ru";

/** Для подписи хватает двух слов: «Шампунь, бальзам для волос». */
const NAME_WORDS = 2;
const names: Partial<Record<Locale, Map<string, string>>> = {};

/** «Зубная паста, паста зубная» и «Соль, соль поваренная» это одно и то же, второй раз не пишем. */
function shortWords(words: string): string {
  const shown: string[] = [];
  const roots = (text: string) => text.toLowerCase().split(" ").map((word) => word.slice(0, 4));
  const within = (a: string, b: string) => roots(a).every((root) => roots(b).includes(root));
  for (const word of words.split(", ")) {
    if (shown.length < NAME_WORDS && !shown.some((other) => within(other, word) || within(word, other))) shown.push(word);
  }
  return shown.join(", ");
}

/** Что лежит под кодом, обычными словами. У редких кодов таких слов нет, остаётся сам код. */
export function kindName(code: string, locale: Locale): string {
  names[locale] ??= new Map(classifierMenu(locale).flatMap(({ items }) => items.map((item): [string, string] => [item.code, shortWords(item.words)])));
  return names[locale].get(code) ?? `ԱՏԳ ${code}`;
}

/** Разделы, в которых у магазина есть товар. Внутри раздела сначала то, чего больше. */
export function sectionsOf(products: readonly Sorted[], locale: Locale): Section[] {
  const groups = new Map<string, Map<string, number>>();
  for (const { adgCode } of products) {
    const code = adgCode.trim();
    const { id } = tillGroup(code);
    const kinds = groups.get(id) ?? new Map<string, number>();
    kinds.set(code, (kinds.get(code) ?? 0) + 1);
    groups.set(id, kinds);
  }
  return SECTIONS.flatMap((group) => {
    const kinds = groups.get(group.id);
    if (!kinds) return [];
    const list = [...kinds].map(([code, count]) => ({ code, count, name: kindName(code, locale) })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
    return [{ group, count: list.reduce((sum, kind) => sum + kind.count, 0), kinds: list }];
  });
}

export function inSection(product: { adgCode: string }, pick: SectionPick): boolean {
  if (pick.code) return product.adgCode.trim() === pick.code;
  return !pick.group || tillGroup(product.adgCode).id === pick.group;
}

const place = new Map(SECTIONS.map((group, index): [string, number] => [group.id, index]));

/** По разделам, внутри по виду товара и по названию: всё одно рядом. */
export function bySection<T extends Sorted>(products: readonly T[], locale: Locale): T[] {
  const collator = new Intl.Collator(locale, { numeric: true });
  const name = (product: T) => (locale === "hy" ? product.nameHy : product.nameRu) || product.nameHy;
  return products
    .map((product) => ({ product, at: place.get(tillGroup(product.adgCode).id)!, name: name(product) }))
    .sort((a, b) => a.at - b.at || a.product.adgCode.localeCompare(b.product.adgCode) || collator.compare(a.name, b.name))
    .map(({ product }) => product);
}

export interface SectionView<T> {
  sections: Section[];
  /** Выбор, который ещё существует: раздел пропадает вместе с последним товаром. */
  pick: SectionPick;
  goods: T[];
}

/** Список для экрана: разделы со счётом и товары выбранного раздела по порядку. */
export function sectionView<T extends Sorted>(products: readonly T[], chosen: SectionPick, locale: Locale): SectionView<T> {
  const sections = sectionsOf(products, locale);
  const section = sections.find(({ group }) => group.id === chosen.group);
  const pick = section && (!chosen.code || section.kinds.some(({ code }) => code === chosen.code)) ? chosen : ALL_SECTIONS;
  return { sections, pick, goods: bySection(products.filter((product) => inSection(product, pick)), locale) };
}

/** Заголовок над строкой списка: раздел, а внутри выбранного раздела вид товара. */
export function sectionHead(product: { adgCode: string }, pick: SectionPick, sections: readonly Section[], locale: Locale): { id: string; name: string; count: number } {
  const section = sections.find(({ group }) => group.id === tillGroup(product.adgCode).id)!;
  if (!pick.group && sections.length > 1) return { id: section.group.id, name: locale === "hy" ? section.group.hy : section.group.ru, count: section.count };
  const kind = section.kinds.find(({ code }) => code === product.adgCode.trim())!;
  return { id: kind.code, name: kind.name, count: kind.count };
}
