import { adminFromRequest, cancelPlanRaise, listTariffPlans, upsertTariffPlan } from "@/lib/admin";
import type { YearOffer } from "@/lib/offer";
import { saveYearOffer, yearOffer } from "@/lib/offer-store";
import { sendPriceNotices } from "@/lib/price-notices";
import { handleDomain, ok, readJson } from "@/lib/api";
import type { TariffPlan } from "@/lib/types";

function deny() {
  return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
}

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  return ok({ plans: await listTariffPlans(false), offer: await yearOffer() });
}

export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return deny();
  try {
    const body = await readJson<Partial<TariffPlan> & { code: string; nameHy: string; nameRu: string; priceAmd: number; maxBranches: number; maxTerminals: number; offer?: Partial<YearOffer>; cancelRaise?: boolean }>(request);
    if (body.offer) return ok({ offer: await saveYearOffer(body.offer) });
    if (body.cancelRaise) return ok({ plan: await cancelPlanRaise(body.code) });
    const plan = await upsertTariffPlan(body);
    if (plan.nextPriceAt) void sendPriceNotices().catch((error: Error) => console.error("price notices failed", error.message));
    return ok({ plan });
  } catch (error) {
    return handleDomain(error);
  }
}
