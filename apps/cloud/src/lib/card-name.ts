import { describeForeign, describeRussian, kindOfCode, shortArmenianName, turnsMeaning, type Kind } from "@marketpro/shared";
import { suggestForName } from "./classifiers";
import { atgForCategory, inArmenian, wholeInArmenian } from "./open-catalog";

export const armenian = (name: string) => /[ա-և]/i.test(name);
/** Название, которое в Армении прочтёт не каждый продавец: только латиница. */
export const latinOnly = (name: string) => !/[\p{Script=Cyrillic}\p{Script=Armenian}]/u.test(name);

/** Раздел источника, если это и есть название товара: «Коньяк», «Крем для рук». Общие разделы («Молочные продукты») кода не имеют. */
function kindOfShelf(category: string, code: string): Kind | null {
  if (!category || /[,()]/.test(category) || atgForCategory(category) !== code) return null;
  const hy = wholeInArmenian(category);
  return hy && !/[a-z]/i.test(hy) ? { hy, ru: category } : null;
}

/**
 * Название карточки на двух языках по названию источника. Если в нём не понят сам товар («Ultimate Addiction», «Фруктис стойкий цвет»),
 * а код известен, впереди ставим, что это. Без кода непонятое остаётся как на упаковке.
 */
export function cardNames(name: string, brand: string, atgCode: string, category = ""): { nameHy: string; nameRu: string } {
  const plain = { nameHy: inArmenian(name, brand), nameRu: name };
  if (!atgCode || armenian(name)) return plain;
  const shelf = kindOfShelf(category, atgCode);
  if (latinOnly(name)) return describeForeign(name, brand, atgCode, shelf, (phrase) => suggestForName(phrase, phrase).some((hit) => hit.code === atgCode)) ?? plain;
  const kind = shelf ?? kindOfCode(atgCode);
  if (!kind || shortArmenianName(name, brand) !== null || turnsMeaning(name)) return plain;
  return { nameHy: `${kind.hy} ${armenian(plain.nameHy) ? plain.nameHy : describeRussian(name, brand)}`.trim(), nameRu: name };
}
