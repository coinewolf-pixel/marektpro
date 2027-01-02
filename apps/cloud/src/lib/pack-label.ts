import { formatAmdAmount, type PackLabel } from "@marketpro/shared";
import { ct } from "./i18n";
import { addDays } from "./period";
import type { RecipeRow } from "./production";
import type { RecipeLabel } from "./types";

type Locale = "hy" | "ru";
/** Сколько граммов в единице. У штук вес неизвестен: такие продукты идут в конце, порядок поправит человек. */
const GRAMS: Record<string, number> = { "կգ": 1000, "գ": 1, "լ": 1000, "մլ": 1 };

/** Состав по рецепту: сначала то, чего больше по весу (ТР ТС 022/2011, 4.4). */
export function compositionOf(lines: RecipeRow["lines"], locale: Locale): string {
  return [...lines]
    .sort((a, b) => b.qty * (GRAMS[b.unit] ?? 0) - a.qty * (GRAMS[a.unit] ?? 0))
    // «Мука, Дрожжи» в строке пишут с маленькой буквы, а марку латиницей не трогаем
    .map((line) => ((locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy).trim().replace(/^[А-ЯЁԱ-Ֆ](?=[а-яёա-ֆև])/, (c) => c.toLowerCase()))
    .filter(Boolean)
    .join(", ");
}

const day = (iso: string) => iso.split("-").reverse().join(".");

export interface LabelChoice extends RecipeLabel {
  locale: Locale;
  /** ГГГГ-ММ-ДД; пустой срок не печатается. */
  madeOn: string;
  expiresOn: string;
  withPrice: boolean;
  copies: number;
}

export const expiryOf = (madeOn: string, shelfDays: number | null): string => (shelfDays === null || !madeOn ? "" : addDays(madeOn, shelfDays));

export function packLabel(recipe: Pick<RecipeRow, "nameHy" | "nameRu" | "salePriceAmd" | "barcode" | "tillCode" | "lines">, choice: LabelChoice): PackLabel {
  const word = (key: "netto" | "made" | "until" | "composition" | "by") => `${ct(choice.locale, `pack.${key}`)}${choice.locale === "hy" ? "՝" : ":"}`;
  return {
    name: (choice.locale === "hy" ? recipe.nameHy : recipe.nameRu) || recipe.nameHy,
    facts: [{ label: word("netto"), text: choice.netto }, { label: word("made"), text: choice.madeOn && day(choice.madeOn) }, { label: word("until"), text: choice.expiresOn && day(choice.expiresOn) }],
    notes: [{ label: word("composition"), text: choice.composition || compositionOf(recipe.lines, choice.locale) }, { label: "", text: choice.note }, { label: word("by"), text: choice.maker }],
    price: choice.withPrice ? `${formatAmdAmount(recipe.salePriceAmd)} ֏` : "",
    barcode: recipe.barcode,
    // штрихкода нет: кассир набирает код с этикетки
    code: recipe.barcode || !recipe.tillCode ? "" : ct(choice.locale, "codes.short").replace("{code}", recipe.tillCode),
    copies: choice.copies,
  };
}
