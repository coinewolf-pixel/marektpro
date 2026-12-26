import { getStore, getTerminal, updateSettings } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession } from "@/lib/rbac-http";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  return ok({ store: getStore(session.storeId), terminal: getTerminal(session.storeId) });
}

export async function POST(request: Request) {
  const session = requirePermission(request, "shift_admin");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const result = await updateSettings(session.storeId, body as never);
    return ok(result);
  } catch (error) {
    return handleDomain(error);
  }
}
