import { getStoreByToken } from "./domain";
import { rememberProgram } from "./program-address";
import { sessionFromRequest } from "./rbac-http";

/** Магазин по ключу кассы (программа и приложение) или по входу в кабинет. */
export async function storeFromRequest(request: Request): Promise<{ id: string; organizationId: string } | null> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
  if (token) {
    const store = await getStoreByToken(token);
    if (store) rememberProgram(request);
    return store ?? null;
  }
  const session = sessionFromRequest(request);
  return session && { id: session.storeId, organizationId: session.organizationId };
}
