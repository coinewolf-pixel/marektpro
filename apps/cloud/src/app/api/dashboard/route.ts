import { dashboard } from "@/lib/domain";
import { requirePermission, scopedBranchId, scopedTerminalId, stripCost } from "@/lib/rbac-http";
import { branchParam, ok, terminalParam } from "@/lib/api";

export async function GET(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  const data = await dashboard(
    session.storeId,
    scopedBranchId(session, branchParam(request) ?? "all"),
    scopedTerminalId(session, terminalParam(request) ?? "all")
  );
  return ok({
    ...data,
    lowStock: data.lowStock.map((p) => stripCost(session.role, p)),
  });
}
