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

/**
 * То же для названия, которое на обоих языках написал магазин: «Պաղպաղակ … վանիլ, շոկոլադ» это мороженое, а не шоколад.
 * Первое слово называет сам товар; если оно на двух языках даёт один код, остальные слова это вкус и начинка.
 */
export function sureForShelf(nameHy: string, nameRu: string): string {
  const [hy, ru] = [nameHy, nameRu].map((name) => sureForName(name.split(/[\s,]/)[0]!, name.split(/[\s,]/)[0]!));
  const head = hy && hy === ru ? hy : "";
  const whole = sureForName(nameHy, nameRu);
  return head && whole && head !== whole ? "" : whole || head;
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
