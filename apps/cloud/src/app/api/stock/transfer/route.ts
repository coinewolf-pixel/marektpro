import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";
import { listTransfers, transferGoods, type TransferInput } from "@/lib/transfers";

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const canCost = hasPermission(session.role, "cost_view");
    const rows = await listTransfers(session.storeId, scopedBranchId(session, branchParam(request)));
    return ok({ transfers: canCost ? rows : rows.map((row) => ({ ...row, totalAmd: null })) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<TransferInput>(request);
    // сотрудник одной точки отправляет товар только со своей
    if (scopedBranchId(session, body.fromBranchId) !== body.fromBranchId) return jsonError("forbidden", 403);
    const doc = await transferGoods(session.storeId, { ...body, author: session.name });
    return ok({ id: doc.id, number: doc.number });
  } catch (error) {
    return handleDomain(error);
  }
}
