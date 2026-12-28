import { ownerNotices, getUserById } from "@/lib/domain";
import { jsonError, requireSession } from "@/lib/rbac-http";
import { ok } from "@/lib/api";
import { isStoreSuspended } from "@/lib/store-status";

export async function GET(request: Request) {
  const session = requireSession(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  const user = await getUserById(session.userId);
  if (!user) return jsonError("unauthorized", 401);
  return ok({
    user,
    session,
    suspended: isStoreSuspended(session.storeId),
    // об оплате узнаёт только тот, кто платит
    ...(user.role === "owner" ? await ownerNotices(session.organizationId) : { billing: null, promo: null, raise: null }),
  });
}
