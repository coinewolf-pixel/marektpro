/**
 * Central legal identity and pricing for MarketPro (marketpro.am).
 * Update company details and plan seat limits here only — landing, legal pages,
 * footer, contacts, billing, invoices, and license enforcement all read this file.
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
  phone: "+374 10 000000",
  whatsapp: "+374 10 000000",
  telegram: "@marketpro_am",
  bankNameHy: "«Ամերիաբանկ» ՓԲԸ",
  bankNameRu: "ЗАО «Америабанк»",
  bankAccount: "1570096460664600",
  idramAccountEnv: "IDRAM_REC_ACCOUNT",
  trialDays: 14,
  graceDays: 3,
  plans: {
    start: { id: "start" as const, priceAmd: 3000, stores: 1, tills: 1, branches: 1 },
    pro: { id: "pro" as const, priceAmd: 7000, stores: 1, tills: 3, branches: 1 },
    network: { id: "network" as const, priceAmd: 15000, stores: 5, tills: 10, branches: 5 },
  },
} as const;

export type PlanId = string;

/** Public Telegram chat URL derived from LEGAL.telegram so every button updates with the handle. */
export function telegramUrl(handle: string = LEGAL.telegram): string {
  const username = handle.trim().replace(/^@+/, "");
  return `https://t.me/${username}`;
}

export function planSeatLimit(planId: PlanId): number {
  const known = LEGAL.plans[planId as keyof typeof LEGAL.plans];
  return known?.tills ?? LEGAL.plans.start.tills;
}

export function planBranchLimit(planId: PlanId): number {
  const known = LEGAL.plans[planId as keyof typeof LEGAL.plans];
  return known?.branches ?? LEGAL.plans.start.branches;
}
