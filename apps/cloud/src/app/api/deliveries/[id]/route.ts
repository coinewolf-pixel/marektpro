import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok } from "@/lib/api";
import { cancelDelivery, getDelivery } from "@/lib/domain";
import { requirePermission } from "@/lib/rbac-http";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const { lines } = await getDelivery(session.storeId, (await context.params).id);
    const canCost = hasPermission(session.role, "cost_view");
    return ok({ lines: lines.map((line) => (canCost ? line : { ...line, costPriceAmd: null })) });
  } catch (error) {
    return handleDomain(error);
  }
}

/** Отмена ошибочного прихода: товар уходит с остатка, запись остаётся. */
export async function DELETE(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    await cancelDelivery(session.storeId, (await context.params).id);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
