import { ownerNotices, getUserById } from "@/lib/domain";
import { jsonError, requireSession } from "@/lib/rbac-http";
import { findAccountant } from "@/lib/accountant-store";
import { ok } from "@/lib/api";
import { storeTakesOrders } from "@/lib/customer-orders";
import { makesOwnGoods } from "@/lib/production";
import { isStoreSuspended } from "@/lib/store-status";

export async function GET(request: Request) {
  const session = requireSession(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  if (session.guest) {
    const accountant = await findAccountant({ id: session.userId });
    if (!accountant) return jsonError("unauthorized", 401);
    return ok({
      user: { id: accountant.id, name: accountant.name, email: accountant.email, role: session.role, storeId: session.storeId },
      session, suspended: isStoreSuspended(session.storeId), billing: null, promo: null, raise: null,
    });
  }
  const user = await getUserById(session.userId);
  if (!user) return jsonError("unauthorized", 401);
  return ok({
    user,
    session,
    suspended: isStoreSuspended(session.storeId),
    makesOwn: session.storeId ? await makesOwnGoods(session.storeId) : false,
    takesOrders: session.storeId ? await storeTakesOrders(session.storeId) : false,
    // об оплате узнаёт только тот, кто платит
    ...(user.role === "owner" ? await ownerNotices(session.organizationId) : { billing: null, promo: null, raise: null }),
  });
}
