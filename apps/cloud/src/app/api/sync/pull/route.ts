import { CLOUD_FEATURES, parseDeviceAsk, pullCatalog } from "@/lib/domain";
import { handleDomain, ok } from "@/lib/api";
import { storeFromRequest } from "@/lib/store-request";
import { tillAccess } from "@/lib/till-access";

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
    const discountsVersion = url.searchParams.get("discounts") ?? undefined;
    const ordersVersion = url.searchParams.get("orders") ?? undefined;
    return ok(await pullCatalog(store.id, since, { deviceId, branchId, catalogVersion, discountsVersion, ordersVersion, deviceAsk: parseDeviceAsk(url.searchParams.get("device")) }));
  } catch (error) {
    return handleDomain(error);
  }
}
