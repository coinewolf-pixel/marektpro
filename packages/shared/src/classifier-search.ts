import { RETAIL_BRANDS, RETAIL_WORDS } from "./classifier-words.js";
import { FOREIGN_WORDS } from "./foreign-words.js";
import { SECTIONS, tillGroup, type TillGroup } from "./till-codes.js";

export interface ClassifierItem {
  code: string;
  nameHy: string;
  nameRu: string;
  kind: "goods" | "service";
}

interface Phrase {
  codes: string[];
  words: string[];
  /** Вес слова: обычное название, марка с одним видом товара, марка с разными. Марка чуть сильнее слова, но «Colgate toothbrush» это щётка. */
  weight: number;
}

/** Слова официальных названий по началу слова: место в списке и само слово. */
type Indexed = Map<string, Array<{ at: number; word: string }>>;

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

/** Похожие слова (sameWord) всегда начинаются с одних трёх букв: остальные можно не сравнивать. */
const beginning = (word: string) => word.slice(0, 3);
function group<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const known = groups.get(key);
    if (known) known.push(row);
    else groups.set(key, [row]);
  }
  return groups;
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
        .map((phrase) => ({ codes, words: searchWords(phrase), weight: brand ? (weak ? 6 : 13) : 10 }))
        .filter((p) => p.words.length > 0);
    });
}

interface ForeignPhrase {
  code: string;
  words: string[];
  /** Главное слово в конце («apple juice») или в начале («jus de pomme»). */
  tail: boolean;
  weight: number;
}

/** Служебные слова выбрасываются, а после этих идёт уже не сам товар, а с чем он или из чего. */
const LINKS = new Set("de la le les du des di del della dei the of and et und en for pour per za para da do el los las il lo".split(" "));
const CUTS = new Set("with in avec mit con sin sans aux au alla al alle all od sa bez ze ohne without from on w na".split(" "));

/** «Pâtes», «PATES» и «pate» одно слово: без знаков над буквами и без множественного числа. */
function foreignWord(word: string): string {
  if (word.length < 4) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh|o)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

export function foldLatin(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, "l")
    .replace(/ß/g, "ss")
    .replace(/ø/g, "o")
    .replace(/đ/g, "dj")
    .replace(/ı/g, "i")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/** Слова латиницей и место, после которого название говорит уже о добавках. */
export function foreignWords(text: string): { words: string[]; main: number } {
  const words: string[] = [];
  let main = Infinity;
  for (const raw of foldLatin(text).match(/[a-z]{2,}/g) ?? []) {
    if (CUTS.has(raw)) main = Math.min(main, words.length || Infinity);
    else if (!LINKS.has(raw) && !NOISE.has(raw)) words.push(foreignWord(raw));
  }
  return { words, main: Math.min(main, words.length) };
}

let foreign: Map<string, ForeignPhrase[]> | null = null;

function foreignIndex(): Map<string, ForeignPhrase[]> {
  if (foreign) return foreign;
  foreign = new Map();
  for (const line of FOREIGN_WORDS.trim().split("\n")) {
    const [head = "", tail = "", lead = ""] = line.split("|");
    for (const [list, isTail] of [[tail, true], [lead, false]] as const) {
      for (const phrase of list.split(",").filter(Boolean)) {
        const { words } = foreignWords(phrase);
        if (words.length === 0) continue;
        const known = foreign.get(words[0]!) ?? [];
        known.push({ code: head.replace("~", ""), words, tail: isTail, weight: head.startsWith("~") ? 5 : 10 });
        foreign.set(words[0]!, known);
      }
    }
  }
  return foreign;
}

function foreignScores(text: string): Map<string, number> {
  const scores = new Map<string, number>();
  if (!/\p{Script=Latin}{3}/u.test(text)) return scores;
  const { words, main } = foreignWords(text);
  for (let at = 0; at < words.length; at += 1) {
    for (const phrase of foreignIndex().get(words[at]!) ?? []) {
      const end = at + phrase.words.length;
      if (end > words.length || phrase.words.some((word, i) => words[at + i] !== word)) continue;
      const away = phrase.tail ? Math.max(0, main - end) : at;
      const base = phrase.weight * phrase.words.length + (phrase.words.length - 1) * 5 + Math.max(0, 4 - away) * 0.8;
      // «cookies with chocolate»: шоколад здесь не товар
      const score = at < main ? base : base * 0.4;
      scores.set(phrase.code, Math.max(scores.get(phrase.code) ?? 0, score));
    }
  }
  return scores;
}

let phrases: Map<string, Phrase[]> | null = null;
const indexed = new WeakMap<readonly ClassifierItem[], Indexed>();

function indexOf(items: readonly ClassifierItem[]): Indexed {
  let index = indexed.get(items);
  if (!index) {
    const words = items.flatMap((item, at) => [...new Set([...searchWords(item.nameHy), ...searchWords(item.nameRu)])].map((word) => ({ at, word })));
    index = group(words, ({ word }) => beginning(word));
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
  phrases ??= group([...parsePhrases(RETAIL_WORDS, false), ...parsePhrases(RETAIL_BRANDS, true)], (phrase) => beginning(phrase.words[0]!));
  const armenian = /[ա-և]/i.test(text);

  const everyday = foreignScores(text);
  for (const phrase of [...new Set(words.map(beginning))].flatMap((start) => phrases!.get(start) ?? [])) {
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

  const official = new Map<number, number>();
  for (const word of words) {
    const best = new Map<number, number>();
    for (const { at, word: nameWord } of indexOf(items).get(beginning(word)) ?? []) {
      const same = sameWord(word, nameWord);
      if (same > (best.get(at) ?? 0)) best.set(at, same);
    }
    for (const [at, same] of best) official.set(at, (official.get(at) ?? 0) + same * 3);
  }
  const found: ClassifierMatch[] = [];
  items.forEach((item, at) => {
    const score = (everyday.get(item.code) ?? 0) + (official.get(at) ?? 0);
    if (score > 0) found.push({ ...item, score });
  });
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
 * Единственный подходящий код, если название называет товар прямо («Grapefruit juice», «Сок яблочный»).
 * Пусто, если есть похожие коды из другой группы: тогда выбирает человек.
 */
export function sureClassifier(items: readonly ClassifierItem[], nameHy: string, nameRu = ""): string {
  // «Oven baked yoghurt with herbs flavour» это чипсы: назван вкус, а не товар
  if (/flavou?r|\btaste\b|со вкусом|համով/i.test(`${nameHy} ${nameRu}`)) return "";
  const code = clearWinner(items, nameHy, nameRu);
  // «Lays Чипсы Oven Baked Yoghurt»: товар назван по-русски, а латиницей марка и вкус
  const [hy, ru] = [withoutLatin(nameHy), withoutLatin(nameRu)];
  return code || hy === nameHy.trim() || !(hy || ru) ? code : clearWinner(items, hy, ru);
}

const withoutLatin = (name: string) => name.replace(/[a-z][a-z'’]*/gi, " ").replace(/\s+/g, " ").trim();

function clearWinner(items: readonly ClassifierItem[], nameHy: string, nameRu: string): string {
  const [best, ...rest] = suggestClassifiers(items, nameHy, nameRu, 40);
  if (!best || best.score < SURE + 1 || best.kind !== "goods") return "";
  return rest.some((hit) => hit.score > best.score * 0.72) ? "" : best.code;
}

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
  return SECTIONS.flatMap((group) => {
    const own = items.filter(({ code, words: text }) => text && tillGroup(code).id === group.id);
    return own.length > 0 ? [{ group, items: own }] : [];
  });
}
