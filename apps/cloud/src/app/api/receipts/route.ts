import { listReceipts, listStoreBranches } from "@/lib/domain";
import { branchParam, ok, terminalParam } from "@/lib/api";
import { requirePermission, scopedBranchId, scopedTerminalId } from "@/lib/rbac-http";
import { listStoreTerminals } from "@/lib/domain";

export async function GET(request: Request) {
  const session = requirePermission(request, "pos_return");
  if (session instanceof Response) return session;
  return ok({
    receipts: await listReceipts(
      session.storeId,
      scopedBranchId(session, branchParam(request)),
      scopedTerminalId(session, terminalParam(request))
    ),
    branches: await listStoreBranches(session.storeId),
    terminals: await listStoreTerminals(session.storeId),
  });
}

/** Возврат регистрирует только ՀԴՄ: его делают в MarketPro POS, облако чек возврата не создаёт. */
export async function POST(request: Request) {
  const session = requirePermission(request, "pos_return");
  if (session instanceof Response) return session;
  return ok({ error: "return_on_till" }, 409);
}
