import { formatAmdAmount } from "@marketpro/shared";
import { createInvoice, getSettingsBundle, getStore, getSubscription, listInvoices, unlinkTerminal } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isPlanId } from "@/lib/billing";
import { requireOwner } from "@/lib/rbac-http";
import { idramConfig, IDRAM_PAYMENT_URL } from "@/lib/idram";
import { notifyOwner } from "@/lib/telegram-bot";
import { listTariffPlans } from "@/lib/admin";

export async function GET(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  const bundle = await getSettingsBundle(session.storeId);
  return ok({
    subscription: await getSubscription(session.organizationId),
    invoices: await listInvoices(session.organizationId),
    plans: await listTariffPlans(true),
    terminals: bundle.terminals,
    store: bundle.store,
    idram: { url: IDRAM_PAYMENT_URL, enabled: idramConfig().enabled },
  });
}

export async function POST(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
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
    const cfg = idramConfig();
    const method = body.method === "bank" ? "bank" : "idram";
    if (method === "idram" && !cfg.enabled) return new Response(JSON.stringify({ error: "idram_disabled" }), { status: 409 });
    const invoice = await createInvoice(session.organizationId, body.planId, method);
    // повторное нажатие возвращает тот же счёт: о нём уже написали
    if (method === "bank" && Date.now() - Date.parse(invoice.createdAt) < 5000) {
      const store = await getStore(session.storeId);
      void notifyOwner((t) => `🧾 ${t("bot.invoice")}\n${store?.name ?? ""}\n№ ${invoice.billNo} · ${formatAmdAmount(invoice.amountAmd)} ֏`, "invoice");
    }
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
