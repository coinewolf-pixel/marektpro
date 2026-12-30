import { openCompany, readAccountant } from "@/lib/accountants";
import { handleDomain, ok, readJson } from "@/lib/api";
import { jsonError } from "@/lib/rbac-http";
import { sessionCookieHeader } from "@/lib/session";

/** Открыть магазин из списка. */
export async function POST(request: Request) {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  try {
    const { storeId = "" } = await readJson<{ storeId?: string }>(request);
    const token = await openCompany(accountant, String(storeId));
    const response = ok({ ok: true });
    response.headers.append("set-cookie", sessionCookieHeader(token));
    return response;
  } catch (error) {
    return handleDomain(error);
  }
}
