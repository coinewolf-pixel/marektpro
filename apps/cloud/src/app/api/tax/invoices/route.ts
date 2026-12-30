import { handleDomain, ok } from "@/lib/api";
import { canReceiveInvoices } from "@/lib/einvoices";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { refreshTax, taxInbox, taxState } from "@/lib/tax-sync";

/** Счета из e-Invoicing для приёмки. Кладовщик видит их, но не логин и не пароль. */
export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  if (!canReceiveInvoices(session.role)) return jsonError("forbidden", 403);
  try {
    const { connected, blocked, error, syncedAt, running, loaded } = await taxState(session.storeId);
    return ok({ connected, blocked, error, syncedAt, running, loaded, invoices: connected ? await taxInbox(session.storeId) : [] });
  } catch (error) {
    return handleDomain(error);
  }
}

/** «Обновить сейчас». */
export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  if (!canReceiveInvoices(session.role)) return jsonError("forbidden", 403);
  try {
    refreshTax(session.storeId);
    return ok({ running: true });
  } catch (error) {
    return handleDomain(error);
  }
}
