import { getStoreByToken, pullCatalog } from "@/lib/domain";
import { handleDomain, ok } from "@/lib/api";
import { sessionFromRequest } from "@/lib/rbac-http";

function storeIdFromRequest(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
  if (token) return getStoreByToken(token)?.id ?? null;
  return sessionFromRequest(request)?.storeId ?? null;
}

export async function GET(request: Request) {
  try {
    const storeId = storeIdFromRequest(request);
    if (!storeId) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    const url = new URL(request.url);
    const since = url.searchParams.get("since") ?? undefined;
    const deviceId = url.searchParams.get("deviceId") ?? undefined;
    const branchId = url.searchParams.get("branchId") ?? undefined;
    return ok(pullCatalog(storeId, since, { deviceId, branchId }));
  } catch (error) {
    return handleDomain(error);
  }
}
