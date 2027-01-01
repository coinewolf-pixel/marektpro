import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok } from "@/lib/api";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";
import type { SessionPayload } from "@/lib/session";
import { cancelTransfer, getTransfer } from "@/lib/transfers";

/** Документ видят обе точки. Отменяет та, что отправила: товар вернётся к ней. */
async function open(session: SessionPayload, id: string) {
  const found = await getTransfer(session.storeId, id);
  const own = scopedBranchId(session, "all");
  return own && own !== "all" && own !== found.transfer.branchId && own !== found.transfer.toBranchId ? null : { ...found, sender: !own || own === "all" || own === found.transfer.branchId };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const found = await open(session, decodeURIComponent((await params).id));
    if (!found) return jsonError("not_found", 404);
    const canCost = hasPermission(session.role, "cost_view");
    return ok(canCost ? found : { ...found, transfer: { ...found.transfer, totalAmd: null }, lines: found.lines.map((line) => ({ ...line, costPriceAmd: null })) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const id = decodeURIComponent((await params).id);
    const found = await open(session, id);
    if (!found) return jsonError("not_found", 404);
    if (!found.sender) return jsonError("forbidden", 403);
    await cancelTransfer(session.storeId, id);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
