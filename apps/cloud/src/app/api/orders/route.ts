import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { cancelOrder, listOrders, saveOrder, type OrderInput } from "@/lib/customer-orders";
import { jsonError, requirePermission, scopedBranchId } from "@/lib/rbac-http";

/** Заказы видят те, кто готовит и следит за складом. Деньги за них берут только на кассе, там же печатается чек. */
export async function GET(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    return ok({ orders: await listOrders(session.storeId, scopedBranchId(session, branchParam(request))) });
  } catch (error) {
    return handleDomain(error);
  }
}

type Body = ({ action: "save" } & Omit<OrderInput, "author">) | { action: "cancel"; id?: string };

export async function POST(request: Request) {
  const session = requirePermission(request, "stock");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Body>(request);
    if (body.action === "save") return ok({ id: await saveOrder(session.storeId, { ...body, branchId: scopedBranchId(session, body.branchId), author: session.name }) });
    if (body.action !== "cancel") return jsonError("invalid_action", 400);
    await cancelOrder(session.storeId, String(body.id ?? ""), scopedBranchId(session, "all"));
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
