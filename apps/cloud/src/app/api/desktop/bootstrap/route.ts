import { desktopBootstrap, getStoreByToken } from "@/lib/domain";
import { handleDomain, ok } from "@/lib/api";
import { sessionFromRequest } from "@/lib/rbac-http";

async function storeIdFromRequest(request: Request): Promise<string | null> {
  const session = sessionFromRequest(request);
  if (session?.storeId) return session.storeId;
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
  if (!token) return null;
  return (await getStoreByToken(token))?.id ?? null;
}

export async function GET(request: Request) {
  try {
    const storeId = await storeIdFromRequest(request);
    if (!storeId) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    const url = new URL(request.url);
    const deviceId = url.searchParams.get("deviceId") ?? undefined;
    return ok(await desktopBootstrap(storeId, deviceId));
  } catch (error) {
    return handleDomain(error);
  }
}
