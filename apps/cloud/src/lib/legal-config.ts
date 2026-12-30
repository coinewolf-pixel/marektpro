/**
 * Central legal identity and pricing for MarketPro (marketpro.am).
 * Company details are the starting values: the platform owner edits them in /admin/settings (lib/contacts.ts),
 * plans live in the database. Trial, grace and fallback limits are read from here.
 */
export const LEGAL = {
  brand: "MarketPro",
  domain: "marketpro.am",
  companyNameHy: "«Գոլդ Քարս» ՍՊԸ",
  companyNameRu: "ООО «Голд Карс»",
  tin: "01068488",
  addressHy: "ՀՀ, ք. Երևան, Աբովյան փող. 1",
  addressRu: "РА, г. Ереван, ул. Абовяна 1",
  email: "legal@marketpro.am",
  supportEmail: "support@marketpro.am",
  telegram: "@marketpro_am",
  /** Почтовый сервер, на котором открыт ящик поддержки. */
  mailHost: "server5.hayhost.am",
  bankNameHy: "«Ամերիաբանկ» ՓԲԸ",
  bankNameRu: "ЗАО «Америабанк»",
  bankAccount: "1570096460664600",
  /** Дата последней правки текста документов. */
  textUpdated: "2026-12-29",
  trialDays: 14,
  graceDays: 3,
  plans: {
    start: { id: "start" as const, priceAmd: 2900, stores: 1, tills: 1, branches: 1 },
    pro: { id: "pro" as const, priceAmd: 9900, stores: 1, tills: 3, branches: 1 },
    network: { id: "network" as const, priceAmd: 14900, stores: 3, tills: 3, branches: 3 },
  },
} as const;

export type PlanId = string;

export function planSeatLimit(planId: PlanId): number {
  const known = LEGAL.plans[planId as keyof typeof LEGAL.plans];
  return known?.tills ?? LEGAL.plans.start.tills;
}

export function planBranchLimit(planId: PlanId): number {
  const known = LEGAL.plans[planId as keyof typeof LEGAL.plans];
  return known?.branches ?? LEGAL.plans.start.branches;
}
