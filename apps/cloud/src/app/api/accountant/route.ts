import { closeAccess, companiesOf, readAccountant } from "@/lib/accountants";
import { ok } from "@/lib/api";
import { jsonError } from "@/lib/rbac-http";

/** Бухгалтер и его магазины. */
export async function GET(request: Request) {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  return ok({ accountant: { email: accountant.email, name: accountant.name }, companies: await companiesOf(accountant) });
}

/** Бухгалтер больше не ведёт этот магазин. */
export async function DELETE(request: Request) {
  const accountant = await readAccountant(request);
  if (!accountant) return jsonError("unauthorized", 401);
  await closeAccess(new URL(request.url).searchParams.get("storeId") ?? "", accountant.email);
  return ok({ ok: true });
}
