/**
 * Central legal identity and pricing for MarketPro (marketpro.am).
 * Update company details and plan seat limits here only — landing, legal pages,
 * footer, contacts, billing, invoices, and license enforcement all read this file.
 */
export const LEGAL = {
  brand: "MarketPro",
  domain: "marketpro.am",
  companyNameHy: "«ՄարկետՊրո» ՍՊԸ",
  companyNameRu: "ООО «МаркетПро»",
  tin: "00000000",
  addressHy: "ՀՀ, ք. Երևան, Աբովյան փող. 1",
  addressRu: "РА, г. Ереван, ул. Абовяна 1",
  email: "legal@marketpro.am",
  supportEmail: "support@marketpro.am",
  phone: "+374 10 000000",
  whatsapp: "+374 10 000000",
  telegram: "@marketpro_am",
  bankNameHy: "«Ամերիաբանկ» ՓԲԸ",
  bankNameRu: "ЗАО «Америабанк»",
  bankAccount: "1570000000000000",
  idramAccountEnv: "IDRAM_REC_ACCOUNT",
  trialDays: 14,
  graceDays: 3,
  plans: {
    start: { id: "start" as const, priceAmd: 3000, stores: 1, tills: 1, branches: 5 },
    pro: { id: "pro" as const, priceAmd: 7000, stores: 1, tills: 2, branches: 10 },
    network: { id: "network" as const, priceAmd: 15000, stores: 10, tills: 5, branches: 20 },
  },
} as const;

export type PlanId = keyof typeof LEGAL.plans;

export function planSeatLimit(planId: PlanId): number {
  return LEGAL.plans[planId].tills;
}

export function planBranchLimit(planId: PlanId): number {
  return LEGAL.plans[planId].branches;
}
