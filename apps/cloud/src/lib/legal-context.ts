import { listTariffPlans } from "./admin";
import { LEGAL } from "./legal-config";
import type { LegalPlan } from "./legal-copy";
import { publicOffer, type YearOffer } from "./offer";
import { yearOffer } from "./offer-store";

/** Действующие тарифы для оферты и дата, когда документ последний раз менялся: текст или цены. */
export async function legalPlans(): Promise<{ plans: LegalPlan[]; offer: YearOffer; updatedAt: string }> {
  const active = await listTariffPlans(true);
  return {
    plans: active.map(({ nameHy, nameRu, priceAmd, maxTerminals, maxBranches, extraTillAmd }) => ({ nameHy, nameRu, priceAmd, maxTerminals, maxBranches, extraTillAmd })),
    offer: publicOffer(await yearOffer()),
    updatedAt: active.reduce((latest, plan) => (plan.updatedAt > latest ? plan.updatedAt : latest), `${LEGAL.textUpdated}T00:00:00.000Z`),
  };
}
