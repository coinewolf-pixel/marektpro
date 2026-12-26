import { listStoreBranches, listStoreTerminals, getStore } from "@/lib/domain";
import { requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  return ok({
    store: await getStore(session.storeId),
    branches: await listStoreBranches(session.storeId),
    terminals: await listStoreTerminals(session.storeId),
  });
}
