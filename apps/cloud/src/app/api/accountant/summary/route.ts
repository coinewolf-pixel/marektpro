import { companySummary, readAccountant } from "@/lib/accountants";
import { handleDomain, ok } from "@/lib/api";
import { readPeriod } from "@/lib/period";
import { jsonError } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  const url = new URL(request.url);
  const period = readPeriod(url);
  if (!period) return jsonError("invalid_period", 400);
  try {
    return ok(await companySummary(accountant, url.searchParams.get("storeId") ?? "", period));
  } catch (error) {
    return handleDomain(error);
  }
}
