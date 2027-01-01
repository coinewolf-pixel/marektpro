import { dashboard } from "@/lib/domain";
import { hasPermission } from "@marketpro/shared";
import { listExpiring } from "@/lib/expiry";
import { requirePermission, scopedBranchId, scopedTerminalId, stripCost } from "@/lib/rbac-http";
import { branchParam, ok, terminalParam } from "@/lib/api";

export async function GET(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  const branchId = scopedBranchId(session, branchParam(request) ?? "all");
  const data = await dashboard(
    session.storeId,
    branchId,
    scopedTerminalId(session, terminalParam(request) ?? "all")
  );
  return ok({
    ...data,
    expiring: hasPermission(session.role, "stock") ? (await listExpiring(session.storeId, 7, branchId)).length : 0,
    lowStock: data.lowStock.map((p) => stripCost(session.role, p)),
  });
}
