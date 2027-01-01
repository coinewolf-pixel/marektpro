import { handleDomain, ok, readJson } from "@/lib/api";
import { applyFills, productFills } from "@/lib/product-fill";
import { requirePermission } from "@/lib/rbac-http";

/** Чем можно дополнить неполные карточки магазина. */
export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  return ok({ items: await productFills(session.storeId) });
}

/** Дополнить выбранные. Что именно записать, сервер решает сам: с экрана приходят только номера карточек. */
export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const { ids } = await readJson<{ ids?: unknown }>(request);
    const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
    return ok({ filled: await applyFills(session.storeId, list) });
  } catch (error) {
    return handleDomain(error);
  }
}
