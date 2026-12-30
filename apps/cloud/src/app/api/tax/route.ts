import { handleDomain, ok, readJson } from "@/lib/api";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { connectTax, disconnectTax, refreshTax, taxState } from "@/lib/tax-sync";

/** Подключение e-Invoicing. Пароль сюда только приходит, обратно не отдаётся. */
export async function GET(request: Request) {
  const session = requirePermission(request, "tax_account");
  if (session instanceof Response) return session;
  return ok(await taxState(session.storeId));
}

export async function POST(request: Request) {
  const session = requirePermission(request, "tax_account");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ action?: string; tin?: string; login?: string; password?: string }>(request);
    switch (body.action) {
      case "connect":
        return ok(await connectTax(session.storeId, body));
      case "disconnect":
        return ok(await disconnectTax(session.storeId));
      case "sync":
        refreshTax(session.storeId);
        return ok({ ...(await taxState(session.storeId)), running: true });
      default:
        return jsonError("invalid_action", 400);
    }
  } catch (error) {
    return handleDomain(error);
  }
}
