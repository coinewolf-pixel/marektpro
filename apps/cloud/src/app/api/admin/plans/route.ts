import { adminFromRequest, listTariffPlans, upsertTariffPlan } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import type { TariffPlan } from "@/lib/types";

function deny() {
  return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
}

export async function GET(request: Request) {
  if (!adminFromRequest(request)) return deny();
  return ok({ plans: await listTariffPlans(false) });
}

export async function POST(request: Request) {
  if (!adminFromRequest(request)) return deny();
  try {
    const body = await readJson<Partial<TariffPlan> & { code: string; nameHy: string; nameRu: string; priceAmd: number; maxBranches: number; maxTerminals: number }>(request);
    return ok({ plan: await upsertTariffPlan(body) });
  } catch (error) {
    return handleDomain(error);
  }
}
