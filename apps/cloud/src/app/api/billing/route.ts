import { getSettingsBundle, getStore, getSubscription, listInvoices, orderInvoice, rememberLocale, unlinkTerminal } from "@/lib/domain";
import { isLocale } from "@/lib/i18n";
import { mailInvoice } from "@/lib/invoice-mail";
import { handleDomain, ok, readJson } from "@/lib/api";
import { isPlanId } from "@/lib/billing";
import { requireOwner } from "@/lib/rbac-http";
import { idramConfig, IDRAM_PAYMENT_URL } from "@/lib/idram";
import { notifyInvoice } from "@/lib/telegram-invoices";
import { listTariffPlans } from "@/lib/admin";
import { publicOffer } from "@/lib/offer";
import { yearOffer } from "@/lib/offer-store";

export async function GET(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  const bundle = await getSettingsBundle(session.storeId);
  return ok({
    subscription: await getSubscription(session.organizationId),
    invoices: await listInvoices(session.organizationId),
    plans: await listTariffPlans(true),
    offer: publicOffer(await yearOffer()),
    terminals: bundle.terminals,
    store: bundle.store,
    idram: { url: IDRAM_PAYMENT_URL, enabled: (await idramConfig()).enabled },
  });
}

export async function POST(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  try {
    const body = await readJson<{ planId?: string; months?: number; extraTills?: number; method?: string; locale?: string; action?: string; terminalId?: string }>(
      request
    );
    if (body.action === "unlinkTerminal") {
      return ok({ terminal: await unlinkTerminal(session.storeId, body.terminalId ?? "") });
    }
    if (!body.planId || !isPlanId(body.planId)) {
      return new Response(JSON.stringify({ error: "invalid_plan" }), { status: 400 });
    }
    const cfg = await idramConfig();
    const method = body.method === "bank" ? "bank" : "idram";
    if (method === "idram" && !cfg.enabled) return new Response(JSON.stringify({ error: "idram_disabled" }), { status: 409 });
    const { invoice, created } = await orderInvoice(session.organizationId, { planId: body.planId, months: body.months ?? 1, extraTills: body.extraTills ?? 0 }, method);
    if (method === "bank" && created) {
      const store = await getStore(session.storeId);
      void notifyInvoice(invoice, store?.name ?? "");
      if (isLocale(body.locale)) await rememberLocale(session.userId, body.locale);
      // счёт виден на странице и без письма: почта может быть выключена
      void mailInvoice(invoice.billNo, true).catch((error: Error) => console.error("order mail skipped", invoice.billNo, error.message));
    }
    return ok({
      invoice,
      checkout: {
        action: IDRAM_PAYMENT_URL,
        fields: {
          EDP_LANGUAGE: body.locale === "ru" ? "RU" : "AM",
          EDP_REC_ACCOUNT: cfg.recAccount,
          EDP_DESCRIPTION: `MarketPro ${invoice.planId}, ${invoice.months} month(s)`,
          EDP_AMOUNT: invoice.amountAmd.toFixed(2),
          EDP_BILL_NO: invoice.billNo,
        },
      },
    });
  } catch (error) {
    return handleDomain(error);
  }
}
