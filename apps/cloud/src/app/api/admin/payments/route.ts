import { adminFromRequest, listAdminPayments } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { cancelInvoice, recordPayment } from "@/lib/domain";
import { mailInvoice } from "@/lib/invoice-mail";
import { confirmPayment, mailPaid } from "@/lib/payments";
import { jsonError } from "@/lib/rbac-http";

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  return ok({ payments: await listAdminPayments() });
}

export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{
      action?: "record" | "confirm" | "cancel" | "send";
      billNo?: string;
      storeId?: string;
      planId?: string;
      months?: number;
      amountAmd?: number;
      extraTills?: number;
      method?: string;
    }>(request);
    if (body.action === "confirm") await confirmPayment(body.billNo ?? "");
    else if (body.action === "send") return ok({ sentTo: await mailInvoice(body.billNo ?? "") });
    else if (body.action === "cancel") await cancelInvoice(body.billNo ?? "");
    else if (body.action === "record") {
      const invoice = await recordPayment({
        storeId: body.storeId ?? "",
        planId: body.planId ?? "",
        months: Number(body.months),
        amountAmd: Number(body.amountAmd),
        ...(body.extraTills === undefined ? {} : { extraTills: Number(body.extraTills) }),
        method: body.method ?? "",
      });
      if (invoice.method !== "free") mailPaid(invoice.billNo);
    } else return jsonError("unknown_action", 400);
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
