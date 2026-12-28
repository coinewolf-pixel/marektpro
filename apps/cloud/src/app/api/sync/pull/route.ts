import { CLOUD_FEATURES, getStoreByToken, pullCatalog } from "@/lib/domain";
import { handleDomain, ok } from "@/lib/api";
import { sessionFromRequest } from "@/lib/rbac-http";
import { tillAccess } from "@/lib/till-access";

async function storeFromRequest(request: Request): Promise<{ id: string; organizationId: string } | null> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
  if (token) return (await getStoreByToken(token)) ?? null;
  const session = sessionFromRequest(request);
  return session && { id: session.storeId, organizationId: session.organizationId };
}

export async function GET(request: Request) {
  try {
    const store = await storeFromRequest(request);
    if (!store) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    const url = new URL(request.url);
    // проверка связи: касса спрашивает каждые 15 секунд, весь каталог ей для этого не нужен
    if (url.searchParams.get("probe")) return ok({ features: CLOUD_FEATURES, access: await tillAccess(store.organizationId) });
    const since = url.searchParams.get("since") ?? undefined;
    const deviceId = url.searchParams.get("deviceId") ?? undefined;
    const branchId = url.searchParams.get("branchId") ?? undefined;
    const catalogVersion = url.searchParams.get("catalogVersion") ?? undefined;
    return ok(await pullCatalog(store.id, since, { deviceId, branchId, catalogVersion }));
  } catch (error) {
    return handleDomain(error);
  }
}
