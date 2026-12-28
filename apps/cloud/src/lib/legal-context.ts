import { listTariffPlans } from "./admin";
import { LEGAL } from "./legal-config";
import type { LegalPlan } from "./legal-copy";

/** Действующие тарифы для оферты и дата, когда документ последний раз менялся: текст или цены. */
export async function legalPlans(): Promise<{ plans: LegalPlan[]; updatedAt: string }> {
  const active = await listTariffPlans(true);
  return {
    plans: active.map(({ nameHy, nameRu, priceAmd, maxTerminals, maxBranches }) => ({ nameHy, nameRu, priceAmd, maxTerminals, maxBranches })),
    updatedAt: active.reduce((latest, plan) => (plan.updatedAt > latest ? plan.updatedAt : latest), `${LEGAL.textUpdated}T00:00:00.000Z`),
  };
}
