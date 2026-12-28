import { adminFromRequest, listAdminPayments } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { cancelInvoice, markInvoicePaid, recordPayment } from "@/lib/domain";
import { jsonError } from "@/lib/rbac-http";

export async function GET(request: Request) {
  if (!adminFromRequest(request)) return jsonError("forbidden", 403);
  return ok({ payments: await listAdminPayments() });
}

export async function POST(request: Request) {
  if (!adminFromRequest(request)) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{
      action?: "record" | "confirm" | "cancel";
      billNo?: string;
      storeId?: string;
      planId?: string;
      months?: number;
      amountAmd?: number;
      extraTills?: number;
      method?: string;
    }>(request);
    if (body.action === "confirm") await markInvoicePaid(body.billNo ?? "", null);
    else if (body.action === "cancel") await cancelInvoice(body.billNo ?? "");
    else if (body.action === "record") {
      await recordPayment({
        storeId: body.storeId ?? "",
        planId: body.planId ?? "",
        months: Number(body.months),
        amountAmd: Number(body.amountAmd),
        ...(body.extraTills === undefined ? {} : { extraTills: Number(body.extraTills) }),
        method: body.method ?? "",
      });
    } else return jsonError("unknown_action", 400);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
