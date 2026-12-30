import { handleDomain, ok, readJson } from "@/lib/api";
import { jsonError, requirePermission } from "@/lib/rbac-http";
import { cancelSupplierPayment, listSuppliers, paySupplier, saveSupplier, type PaymentInput } from "@/lib/suppliers";

export async function GET(request: Request) {
  const session = requirePermission(request, "cost_view");
  if (session instanceof Response) return session;
  try {
    return ok({ suppliers: await listSuppliers(session.storeId) });
  } catch (error) {
    return handleDomain(error);
  }
}

type Body =
  | ({ action: "save"; key?: string } & Parameters<typeof saveSupplier>[1])
  | ({ action: "pay"; key: string } & PaymentInput)
  | { action: "cancelPayment"; id: string };

export async function POST(request: Request) {
  const session = requirePermission(request, "payables");
  if (session instanceof Response) return session;
  try {
    const body = await readJson<Body>(request);
    switch (body.action) {
      case "save":
        return ok({ supplier: await saveSupplier(session.storeId, body) });
      case "pay":
        return ok({ payment: await paySupplier(session.storeId, String(body.key ?? ""), body, session.name) });
      case "cancelPayment":
        return ok({ payment: await cancelSupplierPayment(session.storeId, String(body.id ?? "")) });
      default:
        return jsonError("invalid_action", 400);
    }
  } catch (error) {
    return handleDomain(error);
  }
}
