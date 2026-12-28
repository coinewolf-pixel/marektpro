import { formatAmdAmount } from "@marketpro/shared";
import { listTariffPlans } from "@/lib/admin";
import { termLabel } from "@/lib/billing";
import { companyAddress, companyBank, companyName } from "@/lib/contacts";
import { getStore, listInvoices } from "@/lib/domain";
import { formatDate } from "@/lib/format";
import { ct, isLocale, type CloudI18nKey } from "@/lib/i18n";
import { jsonError, requireOwner } from "@/lib/rbac-http";
import { siteContacts } from "@/lib/site-contacts";

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Счёт на листе А4 для бухгалтера: печать или «Сохранить как PDF» в браузере. Чужой счёт не открывается. */
export async function GET(request: Request) {
  const session = requireOwner(request, { allowSuspended: true });
  if (session instanceof Response) return session;
  const params = new URL(request.url).searchParams;
  const locale = params.get("lang") ?? "hy";
  const lang = isLocale(locale) ? locale : "hy";
  const t = (key: CloudI18nKey) => escape(ct(lang, key));
  const invoice = (await listInvoices(session.organizationId)).find((i) => i.billNo === params.get("no"));
  if (!invoice) return jsonError("invoice_missing", 404);
  const store = await getStore(session.storeId);
  const contacts = await siteContacts();
  const plan = (await listTariffPlans()).find((p) => p.code === invoice.planId);
  const planName = plan ? (lang === "hy" ? plan.nameHy : plan.nameRu) : invoice.planId;
  const details = [termLabel(invoice.months, (key) => ct(lang, key)), invoice.extraTills ? `${ct(lang, "billing.extraTills")}: ${invoice.extraTills}` : ""].filter(Boolean).join(", ");
  const total = `${formatAmdAmount(invoice.amountAmd)} ${t("common.amd")}`;
  const row = (label: string, value: string) => `<tr><th>${label}</th><td>${escape(value)}</td></tr>`;
  const html = `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>MarketPro ${escape(invoice.billNo)}</title>
<style>
@page { size: A4; margin: 18mm; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 760px; padding: 32px 20px; font: 15px/1.5 "Noto Sans Armenian", "Segoe UI", system-ui, sans-serif; color: #111827; background: #fff; }
h1 { margin: 0; font-size: 24px; }
.head { display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; padding-bottom: 18px; border-bottom: 2px solid #111827; }
.head p { margin: 4px 0 0; color: #4b5563; }
.status { padding: 5px 12px; border: 1px solid #111827; border-radius: 6px; font-weight: 600; white-space: nowrap; }
h2 { margin: 26px 0 8px; font-size: 14px; color: #4b5563; font-weight: 600; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 8px 0; text-align: left; vertical-align: top; font-weight: 400; }
.facts th { width: 190px; color: #4b5563; }
.lines { margin-top: 26px; }
.lines th { color: #4b5563; border-bottom: 1px solid #9ca3af; }
.lines td { border-bottom: 1px solid #e5e7eb; }
.lines .num { text-align: right; white-space: nowrap; }
.total td { border-bottom: 0; font-size: 18px; font-weight: 700; padding-top: 14px; }
.note { margin-top: 22px; color: #374151; }
button { margin-top: 26px; padding: 11px 22px; font: inherit; font-weight: 600; color: #fff; background: #1f6bff; border: 0; border-radius: 9px; cursor: pointer; }
@media print { body { padding: 0; } button { display: none; } }
@media (max-width: 520px) { .facts th { width: 42%; padding-right: 12px; } }
</style></head><body>
<div class="head"><div><h1>${t("mail.bill")} ${escape(invoice.billNo)}</h1><p>${escape(formatDate(invoice.createdAt))}</p></div><span class="status">${t(`billing.invoice.${invoice.status}` as CloudI18nKey)}</span></div>
<h2>${t("billing.receiver")}</h2>
<table class="facts">${row(t("invoice.company"), companyName(contacts, lang))}${row(t("contacts.tin"), contacts.tin)}${row(t("invoice.address"), companyAddress(contacts, lang))}${row(t("invoice.bank"), companyBank(contacts, lang))}${row(t("billing.account"), contacts.bankAccount)}</table>
<h2>${t("invoice.payer")}</h2>
<table class="facts">${row(t("invoice.store"), `${store?.name ?? ""} (${store?.publicId ?? ""})`)}</table>
<table class="lines"><thead><tr><th>${t("invoice.service")}</th><th class="num">${t("hero.total")}</th></tr></thead><tbody>
<tr><td>MarketPro «${escape(planName)}»<br>${escape(details)}</td><td class="num">${total}</td></tr>
<tr class="total"><td>${t("invoice.toPay")}</td><td class="num">${total}</td></tr></tbody></table>
${invoice.status === "pending" ? `<p class="note">${t("billing.invoiceHint")}${invoice.validUntil ? ` ${t("billing.payUntil")} ${escape(formatDate(invoice.validUntil))}.` : ""}</p>` : ""}
<button type="button" onclick="print()">${t("invoice.print")}</button>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
}
