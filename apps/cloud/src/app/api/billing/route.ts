import { createInvoice, getSettingsBundle, getSubscription, listInvoices, unlinkTerminal } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isPlanId } from "@/lib/billing";
import { requireOwner } from "@/lib/rbac-http";
import { idramConfig, IDRAM_PAYMENT_URL } from "@/lib/idram";
import { LEGAL } from "@/lib/legal-config";

export async function GET(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  const bundle = getSettingsBundle(session.storeId);
  return ok({
    subscription: getSubscription(session.organizationId),
    invoices: listInvoices(session.organizationId),
    plans: LEGAL.plans,
    terminals: bundle.terminals,
    store: bundle.store,
    idram: { url: IDRAM_PAYMENT_URL, recAccount: idramConfig().recAccount },
    legal: LEGAL,
  });
}

export async function POST(request: Request) {
  const session = requireOwner(request);
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ planId?: string; method?: string; locale?: string; action?: string; terminalId?: string }>(
      request
    );
    if (body.action === "unlinkTerminal") {
      return ok({ terminal: await unlinkTerminal(session.storeId, body.terminalId ?? "") });
    }
    if (!body.planId || !isPlanId(body.planId)) {
      return new Response(JSON.stringify({ error: "invalid_plan" }), { status: 400 });
    }
    const invoice = await createInvoice(session.organizationId, body.planId, body.method ?? "idram");
    const cfg = idramConfig();
    return ok({
      invoice,
      checkout: {
        action: IDRAM_PAYMENT_URL,
        fields: {
          EDP_LANGUAGE: body.locale === "ru" ? "RU" : "AM",
          EDP_REC_ACCOUNT: cfg.recAccount,
          EDP_DESCRIPTION: `MarketPro ${invoice.planId}`,
          EDP_AMOUNT: invoice.amountAmd.toFixed(2),
          EDP_BILL_NO: invoice.billNo,
        },
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
