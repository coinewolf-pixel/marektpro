import { listReceipts, listStoreBranches, returnReceipt } from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  return ok({
    receipts: listReceipts(session.storeId, branchParam(request)),
    branches: listStoreBranches(session.storeId),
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
