import { currentShift, listShifts, listStoreBranches } from "@/lib/domain";
import { branchParam, ok, terminalParam } from "@/lib/api";
import { requirePermission, scopedBranchId, scopedTerminalId } from "@/lib/rbac-http";
import { listStoreTerminals } from "@/lib/domain";

/** Только просмотр: смену открывает и закрывает касса, Z-отчёт печатает ՀԴՄ. */
export async function GET(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  const branchId = scopedBranchId(session, branchParam(request));
  const terminalId = scopedTerminalId(session, terminalParam(request));
  return ok({
    shifts: await listShifts(session.storeId, branchId, terminalId),
    current: (await currentShift(session.storeId, branchId, terminalId)) ?? null,
    branches: await listStoreBranches(session.storeId),
    terminals: await listStoreTerminals(session.storeId),
  });
}
