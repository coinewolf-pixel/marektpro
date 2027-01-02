import { hasPermission } from "@marketpro/shared";
import { handleDomain, ok } from "@/lib/api";
import { cancelProduction, getProduction } from "@/lib/production";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const found = await getProduction(session.storeId, decodeURIComponent((await context.params).id));
    const own = scopedBranchId(session, "all");
    if (own && own !== "all" && own !== found.document.branchId) return jsonError("not_found", 404);
    if (hasPermission(session.role, "cost_view")) return ok({ made: found.made, used: found.used });
    const hide = (rows: typeof found.made) => rows.map((row) => ({ ...row, costPriceAmd: null }));
    return ok({ made: hide(found.made), used: hide(found.used) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    await cancelProduction(session.storeId, decodeURIComponent((await context.params).id), scopedBranchId(session, "all"));
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
