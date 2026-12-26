import { closeShift, currentShift, listShifts, listStoreBranches, openShift, recordCashOp } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const branchId = branchParam(request);
  return ok({
    shifts: listShifts(session.storeId, branchId),
    current: currentShift(session.storeId, branchId) ?? null,
    branches: listStoreBranches(session.storeId),
  });
}

export async function POST(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{
      action: "open" | "close" | "cash";
      openingCashAmd?: number;
      closingCashAmd?: number;
      isCashIn?: boolean;
      amountAmd?: number;
      description?: string;
      branchId?: string;
    }>(request);
    if (body.action === "open") {
      return ok({ shift: await openShift(session.storeId, session.userId, body.openingCashAmd ?? 0, body.branchId) });
    }
    const admin = requirePermission(request, "shift_admin");
    if (admin instanceof Response) return admin;
    if (body.action === "close") {
      return ok({ shift: await closeShift(session.storeId, body.closingCashAmd ?? 0, body.branchId) });
    }
    return ok({
      op: await recordCashOp(session.storeId, {
        isCashIn: Boolean(body.isCashIn),
        amountAmd: body.amountAmd ?? 0,
        description: body.description,
        branchId: body.branchId,
      }),
    });
  } catch (error) {
    return handleDomain(error);
  }
}
