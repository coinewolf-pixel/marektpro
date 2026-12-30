import { hasPermission } from "@marketpro/shared";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { listCounts, saveCount, type CountLine } from "@/lib/domain";
import { requirePermission, scopedBranchId } from "@/lib/rbac-http";
import type { Delivery } from "@/lib/types";

/** Суммы считаются по закупочной цене: без права её видеть они не уходят с сервера. */
const hideSums = (row: Delivery) => ({ ...row, totalAmd: null, surplusAmd: null, shortageAmd: null });

export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const rows = await listCounts(session.storeId, scopedBranchId(session, branchParam(request)));
    return ok({ counts: hasPermission(session.role, "cost_view") ? rows : rows.map(hideSums) });
  } catch (error) {
    return handleDomain(error);
  }
}

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ batchId?: string; branchId?: string; lines: CountLine[]; zeroRest?: boolean }>(request);
    const count = await saveCount(session.storeId, {
      batchId: body.batchId,
      lines: body.lines,
      zeroRest: body.zeroRest === true,
      branchId: scopedBranchId(session, body.branchId),
      author: session.name,
    });
    return ok({ count: hasPermission(session.role, "cost_view") ? count : hideSums(count) });
  } catch (error) {
    return handleDomain(error);
  }
}
