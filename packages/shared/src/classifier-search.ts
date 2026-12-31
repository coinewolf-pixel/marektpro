import { RETAIL_BRANDS, RETAIL_WORDS } from "./classifier-words.js";
import { TILL_GROUPS, tillGroup, type TillGroup } from "./till-codes.js";

export interface ClassifierItem {
  code: string;
  nameHy: string;
  nameRu: string;
  kind: "goods" | "service";
}

interface Phrase {
  codes: string[];
  words: string[];
  /** Вес слова: обычное название, марка с одним видом товара, марка с разными. */
  weight: number;
}

interface Indexed {
  item: ClassifierItem;
  words: string[];
}

/** Меры, проценты и служебные слова не говорят, что это за товар. */
const NOISE = new Set("л мл г гр кг мг шт штук уп см мм м м2 լ մլ գ գր կգ հատ մ սմ l ml g gr kg pcs x х и с в на из для без по от или և ու կամ համար առանց".split(" "));

/** Одна запись для разных написаний: регистр, ё, слитная և, знаки препинания. */
export function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/և/g, "եւ")
    .split(/[^\p{L}\p{N}']+/u)
    .filter((w) => w.length > 1 && !NOISE.has(w) && !/^\d+([.,]\d+)?\p{L}{0,2}$/u.test(w));
}

/** 1 — то же слово, 0.7 — то же слово с другим окончанием, 0 — разные. */
export function sameWord(a: string, b: string): number {
  if (a === b) return 1;
  const short = Math.min(a.length, b.length);
  const long = Math.max(a.length, b.length);
  if (short < 3 || long - short > 3) return 0;
  let common = 0;
  while (common < short && a[common] === b[common]) common += 1;
  // короткие слова: только окончание сверху («сок» → «соки») или последняя буква («пиво» → «пива»)
  if (short === 3) return common === 3 && long <= 5 ? 0.7 : 0;
  if (short === 4) return (common === 4 && long <= 6) || (common === 3 && long === 4) ? 0.7 : 0;
  return common >= Math.max(4, long - 3, short - (short >= 7 ? 2 : 1)) ? 0.7 : 0;
}

function parsePhrases(source: string, brand: boolean): Phrase[] {
  return source
    .trim()
    .split("\n")
    .flatMap((line) => {
      const [head, ...lists] = line.split("|");
      const weak = head!.startsWith("~");
      const codes = head!.replace("~", "").split(",");
      return lists
        .join(",")
        .split(",")
        .map((phrase) => ({ codes, words: searchWords(phrase), weight: brand ? (weak ? 6 : 16) : 10 }))
        .filter((p) => p.words.length > 0);
    });
}

let phrases: Phrase[] | null = null;
const indexed = new WeakMap<readonly ClassifierItem[], Indexed[]>();

function indexOf(items: readonly ClassifierItem[]): Indexed[] {
  let index = indexed.get(items);
  if (!index) {
    index = items.map((item) => ({ item, words: [...new Set([...searchWords(item.nameHy), ...searchWords(item.nameRu)])] }));
    indexed.set(items, index);
  }
  return index;
}

export interface ClassifierMatch extends ClassifierItem {
  score: number;
}

/**
 * Поиск по официальному списку: по цифрам кода, по словам официального названия и по обычным названиям товаров
 * («кола», «շամպուն», «Snickers 50 г»). Годится и для поля поиска, и для подсказки по названию товара.
 */
export function rankClassifiers(items: readonly ClassifierItem[], query: string, limit = 20): ClassifierMatch[] {
  const text = query.trim();
  if (/^\d{1,2}(\.\d{0,2})?$|^\d{3,4}$/.test(text)) {
    return items.filter((i) => i.code.startsWith(text)).slice(0, limit).map((i) => ({ ...i, score: 100 }));
  }
  const words = searchWords(text);
  if (words.length === 0) return [];
  phrases ??= [...parsePhrases(RETAIL_WORDS, false), ...parsePhrases(RETAIL_BRANDS, true)];
  const armenian = /[ա-և]/i.test(text);

  const everyday = new Map<string, number>();
  for (const phrase of phrases) {
    let sum = 0;
    let place = words.length;
    for (const word of phrase.words) {
      let best = 0;
      for (let i = 0; i < words.length; i += 1) {
        const same = sameWord(word, words[i]!);
        if (same > best) {
          best = same;
          place = Math.min(place, i);
        }
      }
      // марка узнаётся только целиком: «Марс» и «марсель» разные вещи
      if (best === 0 || (phrase.weight !== 10 && best < 1)) {
        sum = 0;
        break;
      }
      sum += best;
    }
    if (sum === 0) continue;
    // по-русски главное слово обычно первое («сок яблоко»), по-армянски последнее («խնձորի հյութ»)
    const order = armenian ? place : words.length - 1 - place;
    const score = phrase.weight * sum + (phrase.words.length - 1) * 5 + Math.min(order, 4) * 0.8;
    phrase.codes.forEach((code, i) => everyday.set(code, Math.max(everyday.get(code) ?? 0, score - i)));
  }

  const found: ClassifierMatch[] = [];
  for (const { item, words: nameWords } of indexOf(items)) {
    let official = 0;
    for (const word of words) {
      let best = 0;
      for (const nameWord of nameWords) {
        const same = sameWord(word, nameWord);
        if (same > best) best = same;
        if (best === 1) break;
      }
      official += best * 3;
    }
    const score = (everyday.get(item.code) ?? 0) + official;
    if (score > 0) found.push({ ...item, score });
  }
  return found.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code)).slice(0, limit);
}

/**
 * Коды, которые стоит предложить для товара с таким названием. Пусто, если уверенного совпадения нет:
 * лучше попросить выбрать код, чем подсказать чужой.
 */
export function suggestClassifiers(items: readonly ClassifierItem[], nameHy: string, nameRu = "", limit = 4): ClassifierMatch[] {
  const merged = new Map<string, ClassifierMatch>();
  for (const name of new Set([nameHy, nameRu].map((n) => n.trim()).filter((n) => n.length > 1))) {
    for (const hit of rankClassifiers(items, name, 8)) {
      if (hit.score < 6) continue;
      const known = merged.get(hit.code);
      merged.set(hit.code, { ...hit, score: Math.max(hit.score, known?.score ?? 0) + (known ? 2 : 0) });
    }
  }
  const sorted = [...merged.values()].sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  const top = sorted[0]?.score ?? 0;
  return sorted.filter((hit) => hit.score >= top * 0.45).slice(0, limit);
}

/** С такой оценкой слово из названия узнано целиком («Сигарет», «Ծխախոտ»), а не похоже на что-то. */
const SURE = 9;

/**
 * Подходящий код, если нынешний названию противоречит («Сигареты» с кодом корма для скота).
 * null: код подходит или по названию это не понять. Код услуги не обсуждаем: его выбирают не по товару.
 */
export function classifierDoubt(items: readonly ClassifierItem[], code: string, nameHy: string, nameRu = ""): ClassifierMatch | null {
  const chapter = /^(\d{2})\d{2}$/.exec(code.trim())?.[1];
  if (!chapter) return null;
  const hits = suggestClassifiers(items, nameHy, nameRu, 40);
  const best = hits[0];
  if (!best || best.score < SURE || best.kind !== "goods") return null;
  return hits.some((hit) => hit.code.startsWith(chapter)) ? null : best;
}

export interface ClassifierChoice {
  code: string;
  /** Что сюда относится, обычными словами. */
  words: string;
}

const WORDS_SHOWN = 6;

/** Коды ԱՏԳ по категориям кассы, названные обычными словами: выбирают глазами, когда название ничего не подсказало. */
export function classifierMenu(locale: "hy" | "ru"): ClassifierMenu {
  menus[locale] ??= buildMenu(locale);
  return menus[locale];
}

type ClassifierMenu = ReadonlyArray<{ group: TillGroup; items: readonly ClassifierChoice[] }>;
const menus: Partial<Record<"hy" | "ru", ClassifierMenu>> = {};

function buildMenu(locale: "hy" | "ru"): ClassifierMenu {
  const words = new Map<string, string[]>();
  for (const line of RETAIL_WORDS.trim().split("\n")) {
    const [head = "", ru = "", hy = ""] = line.split("|");
    // строка с несколькими кодами названа по самому частому, остальные есть в своих строках
    const code = head.replace("~", "").split(",")[0]!;
    words.set(code, [...(words.get(code) ?? []), ...(locale === "hy" ? hy : ru).split(",").filter(Boolean)]);
  }
  const items = [...words].sort(([a], [b]) => a.localeCompare(b)).map(([code, list]) => {
    const text = [...new Set(list)].slice(0, WORDS_SHOWN).join(", ");
    return { code, words: text.charAt(0).toUpperCase() + text.slice(1) };
  });
  return TILL_GROUPS.flatMap((group) => {
    const own = items.filter(({ code, words: text }) => text && tillGroup(code).id === group.id);
    return own.length > 0 ? [{ group, items: own }] : [];
  });
}
