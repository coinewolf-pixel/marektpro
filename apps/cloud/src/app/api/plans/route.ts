import { listTariffPlans } from "@/lib/admin";
import { ok } from "@/lib/api";

export async function GET() {
  return ok({ plans: await listTariffPlans(true) });
}
