import { listReceipts, listStoreBranches, returnReceipt } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson, terminalParam } from "@/lib/api";
import { requirePermission, requireSession, scopedBranchId, scopedTerminalId } from "@/lib/rbac-http";
import { listStoreTerminals } from "@/lib/domain";

export async function GET(request: Request) {
  const session = requireSession(request);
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

export async function POST(request: Request) {
  const session = requirePermission(request, "pos_return");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{
      receiptId: string;
      items?: Array<{ rpid: number; quantity: number }>;
      method?: "proportional" | "cash" | "card";
    }>(request);
    const receipt = await returnReceipt(session.storeId, body);
    return ok({ receipt });
  } catch (error) {
    return handleDomain(error);
  }
}
