/**
 * Central legal identity for MarketPro (marketpro.am).
 * Update company details here only — landing, offer, privacy, terms, and invoices read this file.
 */
export const LEGAL = {
  brand: "MarketPro",
  domain: "marketpro.am",
  companyNameHy: "«ՄարկետՊրո» ՍՊԸ",
  companyNameRu: "ООО «МаркетПро»",
  tin: "00000000",
  addressHy: "ՀՀ, ք. Երևան",
  addressRu: "РА, г. Ереван",
  email: "legal@marketpro.am",
  supportEmail: "support@marketpro.am",
  phone: "+374 00 000000",
  bankNameHy: "Բանկը կնշվի պայմանագրում",
  bankNameRu: "Банк указывается в счёте",
  bankAccount: "0000000000000000",
  idramAccountEnv: "IDRAM_REC_ACCOUNT",
  trialDays: 14,
  graceDays: 3,
  plans: {
    start: { id: "start" as const, priceAmd: 3000, stores: 1, tills: 1 },
    pro: { id: "pro" as const, priceAmd: 7000, stores: 1, tills: 3 },
    network: { id: "network" as const, priceAmd: 15000, stores: 10, tills: 20 },
  },
} as const;

export type PlanId = keyof typeof LEGAL.plans;
