import { dashboard } from "@/lib/domain";
import { requireSession, stripCost } from "@/lib/rbac-http";
import { ok } from "@/lib/api";

export async function GET(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  const data = dashboard(session.storeId);
  return ok({
    ...data,
    lowStock: data.lowStock.map((p) => stripCost(session.role, p)),
  });
}
