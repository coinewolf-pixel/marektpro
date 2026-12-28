import { readFileSync } from "node:fs";
import path from "node:path";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import { rankClassifiers, suggestClassifiers } from "@marketpro/shared";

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

function dataPath(file: string): string {
  const candidates = [
    path.join(process.cwd(), "data", "classifiers", file),
    path.join(process.cwd(), "..", "..", "data", "classifiers", file),
    path.join(process.cwd(), "..", "data", "classifiers", file),
  ];
  for (const candidate of candidates) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      /* try next */
    }
  }
  return candidates[0]!;
}

let cache: ClassifierHit[] | null = null;

export function loadClassifiers(): ClassifierHit[] {
  if (cache) return cache;
  const atg = JSON.parse(readFileSync(dataPath("atg_aa_2026_official.json"), "utf8")) as AtgFile;
  const adgt = JSON.parse(readFileSync(dataPath("adgt_services_official.json"), "utf8")) as AdgtFile;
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
