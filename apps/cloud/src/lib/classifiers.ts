import { readFileSync } from "node:fs";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import { classifierDoubt, rankClassifiers, suggestClassifiers, sureClassifier } from "@marketpro/shared";
import { dataPath } from "./data-path";

export interface ClassifierHit {
  code: string;
  nameHy: string;
  nameRu: string;
  kind: "goods" | "service";
}

interface AtgFile {
  items: Array<{ code: string; name_hy: string; name_ru: string }>;
}

interface AdgtFile {
  items: Array<{ code: string; name_hy: string; kind: string }>;
}

let cache: ClassifierHit[] | null = null;

export function loadClassifiers(): ClassifierHit[] {
  if (cache) return cache;
  const atg = JSON.parse(readFileSync(dataPath("classifiers", "atg_aa_2026_official.json"), "utf8")) as AtgFile;
  const adgt = JSON.parse(readFileSync(dataPath("classifiers", "adgt_services_official.json"), "utf8")) as AdgtFile;
  const goods: ClassifierHit[] = atg.items.map((item) => ({
    code: item.code,
    nameHy: item.name_hy,
    nameRu: item.name_ru,
    kind: "goods",
  }));
  const services: ClassifierHit[] = adgt.items
    .filter((item) => item.kind === "service")
    .map((item) => ({
      code: item.code,
      nameHy: item.name_hy,
      nameRu: item.name_hy,
      kind: "service",
    }));
  cache = [...goods, ...services];
  return cache;
}

/** Поиск по коду, официальному и обычному названию («кола», «շամպուն»). Пустой запрос: начало списка. */
export function searchClassifiers(query: string, limit = 20): ClassifierHit[] {
  const all = loadClassifiers();
  return query.trim() ? rankClassifiers(all, query, limit) : all.slice(0, limit);
}

/** Коды, подходящие товару по названию: магазин выбирает один из них. */
export function suggestForName(nameHy: string, nameRu = "", limit = 4): ClassifierHit[] {
  return suggestClassifiers(loadClassifiers(), nameHy, nameRu, limit).map(({ code, nameHy: hy, nameRu: ru, kind }) => ({ code, nameHy: hy, nameRu: ru, kind }));
}

/** Код, который подходит названию, если нынешний ему противоречит. null: всё в порядке или по названию не понять. */
export function doubtForName(code: string, nameHy: string, nameRu = ""): ClassifierHit | null {
  const hit = classifierDoubt(loadClassifiers(), code, nameHy, nameRu);
  return hit && { code: hit.code, nameHy: hit.nameHy, nameRu: hit.nameRu, kind: hit.kind };
}

/** Код, который однозначно следует из названия («Сок яблочный»). Пусто, если подходят несколько: выбирает человек. */
export function sureForName(nameHy: string, nameRu = ""): string {
  return sureClassifier(loadClassifiers(), nameHy, nameRu);
}

const DESCRIBES = /(ый|ий|ой|ая|яя|ое|ее|ые|ие)$/;
const TOYS = "9503";
const CONTINUES = new Set(["для", "от", "против"]);

/**
 * Начало русского названия, где назван сам товар: «Легкий питательный крем для тела Чайная роза …» → «Легкий питательный крем для тела».
 * Дальше идут марка, вкус, аромат и рисунок, и по ним кода не выбирают: «Дезодорант Яркий букет» не цветы.
 */
function goodsPart(name: string): string {
  const words = name.replace(/\([^)]*\)/g, " ").match(/[а-яё-]+|[^\sа-яё-]+/gi) ?? [];
  const out: string[] = [];
  let named = false;
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at]!.toLowerCase();
    if (!/^[а-яё-]+$/.test(word)) {
      if (named) break;
      continue;
    }
    if (named && CONTINUES.has(word)) {
      out.push(word);
      do out.push(words[(at += 1)] ?? "");
      while (at < words.length - 1 && DESCRIBES.test(words[at]!.toLowerCase()));
      break;
    }
    // «тушь водостойкая», «кресло детское»: определение после товара ещё о нём
    if (named && !DESCRIBES.test(word)) break;
    out.push(word);
    named ||= !DESCRIBES.test(word) && word.length > 2;
  }
  return named ? out.join(" ").trim() : "";
}

/** Код для названия, которое есть только по-русски: сначала по самому товару, потом по всему названию. */
export function sureForRussian(name: string): string {
  // «Коляска кукольная», «игрушечный пылесос»
  if (/игрушечн|кукольн/i.test(name)) return TOYS;
  const goods = goodsPart(name);
  const head = goods && sureForName(goods, goods);
  return head || sureForName(name, name);
}

const firstWord = (name: string) => name.split(/[\s,]/)[0]!;
/** «Корзина д/мел.»: обрывок слова похож на «мел», а это мелочи. */
const withoutCuts = (name: string) => name.replace(/(^|[\s/])[а-яё]+\.(?=\s|\S|$)/giu, "$1").replace(/(^|\s)[дсбв]\/\S*/giu, " ");
/** Еда и не еда: группы 01–24 и остальные. */
const isFood = (code: string) => Number(code.slice(0, 2)) <= 24;

/**
 * То же для названия, которое на обоих языках написал магазин: «Պաղպաղակ … վանիլ, շոկոլադ» это мороженое, а не шоколад.
 * Первое слово называет сам товар; если оно на двух языках даёт один код, остальные слова это вкус и начинка.
 * section: отдел, в котором товар лежит у магазина. Ополаскиватель Gum из отдела «Гигиена рта» не может быть жвачкой.
 */
export function sureForShelf(nameHy: string, nameRu: string, section: readonly string[] = []): string {
  const ruName = withoutCuts(nameRu);
  const [hy, ru] = [nameHy, ruName].map((name) => sureForName(firstWord(name), firstWord(name)));
  const head = hy && hy === ru ? hy : "";
  const whole = sureForName(nameHy, ruName);
  const code = head && whole && head !== whole ? "" : whole || head;
  const shelf = code && section[0] ? sureForName(section[0], section[1] ?? "") : "";
  return shelf && isFood(shelf) !== isFood(code) ? "" : code;
}

export function isOfficialClassifierCode(code: string): boolean {
  if (!isValidClassifierCode(code)) return false;
  return loadClassifiers().some((item) => item.code === code.trim());
}

export function isOfficialAtgGoodsCode(code: string): boolean {
  const trimmed = code.trim();
  if (!/^\d{4}$/.test(trimmed)) return false;
  return loadClassifiers().some((item) => item.kind === "goods" && item.code === trimmed);
}

export function atgHeadingCount(): number {
  return loadClassifiers().filter((item) => item.kind === "goods").length;
}
