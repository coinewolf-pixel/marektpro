import { listTariffPlans } from "@/lib/admin";
import { ok } from "@/lib/api";
import { publicOffer } from "@/lib/offer";
import { yearOffer } from "@/lib/offer-store";

export async function GET() {
  return ok({ plans: await listTariffPlans(true), offer: publicOffer(await yearOffer()) });
}
