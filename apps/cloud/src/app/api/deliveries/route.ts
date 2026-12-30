import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok } from "@/lib/api";
import { listDeliveries } from "@/lib/domain";
import { requirePermission, scopedBranchId } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const canCost = hasPermission(session.role, "cost_view");
    const rows = await listDeliveries(session.storeId, scopedBranchId(session, branchParam(request)));
    return ok({ deliveries: rows.map((row) => (canCost ? row : { ...row, totalAmd: null, otherAmd: 0 })) });
  } catch (error) {
    return handleDomain(error);
  }
}
