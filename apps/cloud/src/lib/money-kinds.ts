import type { CloudI18nKey } from "./i18n";

/** На что магазин тратит деньги. Закупка товара сюда не входит: она становится расходом, когда товар продан. */
export const EXPENSE_KINDS = ["rent", "salary", "utilities", "taxes", "bank", "transport", "supplies", "repair", "ads", "other"] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

export const isExpenseKind = (value: unknown): value is ExpenseKind => EXPENSE_KINDS.includes(value as ExpenseKind);
export const kindKey = (kind: ExpenseKind): CloudI18nKey => `mon.${kind}`;

/** Слова в назначении платежа. Порядок важен: «աշխատավարձ» (зарплата) содержит «վարձ» (аренда). */
const WORDS: Array<[ExpenseKind, RegExp]> = [
  ["salary", /աշխատավարձ|зарплат|заработн|salary|payroll/i],
  ["bank", /միջնորդավճար|կոմիսիոն|комисси|սպասարկման վճար|обслуживание сч|commission|bank fee|service fee/i],
  ["taxes", /հարկ|պետական բյուջե|եկամտային|налог|в бюджет|\btax/i],
  ["utilities", /էլեկտր|գազամատ|բնական գազ|ջրամատ|կոմունալ|ինտերնետ|коммунал|электроэнерг|интернет|водоснаб|electric|internet|utilit/i],
  ["rent", /վարձ|аренд|\brent\b/i],
  ["transport", /տրանսպորտ|առաքում|բենզին|վառելիք|доставк|транспорт|бензин|топлив|такси|fuel|taxi|delivery/i],
  ["ads", /գովազդ|реклам|advert|facebook|google ads/i],
  ["repair", /վերանորոգ|նորոգ|ремонт|repair/i],
  ["supplies", /տոպրակ|տնտեսական|пакет|хозтовар|канцеляр|packag/i],
];

export const guessKind = (text: string): ExpenseKind | null => WORDS.find(([, words]) => words.test(text))?.[0] ?? null;
