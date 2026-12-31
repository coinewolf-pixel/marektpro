import { formatAmdAmount } from "@marketpro/shared";
import { listTariffPlans } from "./admin";
import { paidPeriod, termLabel } from "./billing";
import { companyAddress, companyBank, companyName } from "./contacts";
import { getStore } from "./domain";
import { formatDate } from "./format";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { LEGAL } from "./legal-config";
import { siteContacts } from "./site-contacts";
import type { Invoice } from "./types";

type Fact = [label: string, value: string];

/** Счёт готовыми строками: одинаковый на странице, в PDF и в письме. */
export interface InvoiceDoc {
  locale: Locale;
  billNo: string;
  title: string;
  date: string;
  paid: boolean;
  open: boolean;
  status: string;
  receiverTitle: string;
  receiver: Fact[];
  payerTitle: string;
  payer: Fact[];
  serviceTitle: string;
  service: string;
  details: string;
  amountTitle: string;
  toPay: string;
  total: string;
  purposeTitle: string;
  purposeHint: string;
  validUntil: string;
  /** Условие отказа от года; у счёта за месяц его нет. */
  terms: string;
  /** Куда обратиться: сайт, почта, телефон, Telegram. */
  footer: string;
}

export async function invoiceDoc(invoice: Invoice, locale: Locale): Promise<InvoiceDoc> {
  const t = (key: CloudI18nKey) => ct(locale, key);
  const [store, contacts, plans] = await Promise.all([getStore(invoice.storeId), siteContacts(), listTariffPlans()]);
  const plan = plans.find((p) => p.code === invoice.planId);
  const open = invoice.status === "pending";
  return {
    locale,
    billNo: invoice.billNo,
    title: `${t("mail.bill")} ${invoice.billNo}`,
    date: formatDate(invoice.createdAt),
    paid: invoice.status === "paid",
    open,
    status: `${t(`billing.invoice.${invoice.status}` as CloudI18nKey)}${invoice.paidAt ? ` ${formatDate(invoice.paidAt)}` : ""}`,
    receiverTitle: t("billing.receiver"),
    receiver: [
      [t("invoice.company"), companyName(contacts, locale)],
      [t("contacts.tin"), contacts.tin],
      [t("invoice.address"), companyAddress(contacts, locale)],
      [t("invoice.bank"), companyBank(contacts, locale)],
      [t("billing.account"), contacts.bankAccount],
    ],
    payerTitle: t("invoice.payer"),
    payer: [[t("invoice.store"), `${store?.name ?? ""} (${store?.publicId ?? ""})`]],
    serviceTitle: t("invoice.service"),
    service: `MarketPro «${plan ? (locale === "hy" ? plan.nameHy : plan.nameRu) : invoice.planId}»`,
    details: [termLabel(invoice.months, t), paidPeriod(invoice), invoice.extraTills ? `${t("billing.extraTills")}: ${invoice.extraTills}` : ""].filter(Boolean).join(", "),
    amountTitle: t("admin.amount"),
    toPay: t(open ? "invoice.toPay" : "hero.total"),
    total: `${formatAmdAmount(invoice.amountAmd)} ${t("common.amd")}`,
    purposeTitle: t("invoice.purpose"),
    purposeHint: t("invoice.purposeHint"),
    validUntil: open && invoice.validUntil ? `${t("billing.payUntil")} ${formatDate(invoice.validUntil)}.` : "",
    terms: invoice.months === 12 && invoice.amountAmd > 0 ? t("billing.yearQuit") : "",
    footer: ["MarketPro", LEGAL.domain, contacts.supportEmail || contacts.email, contacts.phone, contacts.telegram && `Telegram ${contacts.telegram}`].filter(Boolean).join(" · "),
  };
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function invoiceHtml(doc: InvoiceDoc): string {
  const e = escape;
  const t = (key: CloudI18nKey) => e(ct(doc.locale, key));
  const facts = (rows: Fact[]) => `<table class="facts">${rows.map(([label, value]) => `<tr><th>${e(label)}</th><td>${e(value)}</td></tr>`).join("")}</table>`;
  return `<!DOCTYPE html>
<html lang="${doc.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>MarketPro ${e(doc.billNo)}</title>
<style>
@page { size: A4; margin: 18mm; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 760px; padding: 32px 20px; font: 15px/1.5 "Noto Sans Armenian", "Segoe UI", system-ui, sans-serif; color: #111827; background: #fff; }
h1 { margin: 0; font-size: 24px; }
.brand { display: flex; align-items: center; gap: 10px; margin-bottom: 26px; font-size: 20px; font-weight: 700; }
.brand b { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 10px; background: #1f6bff; color: #fff; font-size: 14px; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.foot { margin: 34px 0 0; padding-top: 12px; border-top: 1px solid #e5e7eb; font-size: 13px; color: #4b5563; }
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
.purpose { margin-top: 22px; padding: 14px 18px; border: 2px solid #1f6bff; border-radius: 9px; }
.purpose b { display: block; font-size: 24px; letter-spacing: .04em; }
.purpose p { margin: 4px 0 0; color: #374151; }
.terms { margin: 18px 0 0; font-size: 13px; color: #4b5563; }
.buttons { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 26px; }
.buttons > * { padding: 11px 22px; font: inherit; font-weight: 600; color: #fff; background: #1f6bff; border: 1px solid #1f6bff; border-radius: 9px; cursor: pointer; text-decoration: none; }
.buttons > * + * { color: #1f6bff; background: #fff; }
@media print { body { padding: 0; } .buttons { display: none; } }
@media (max-width: 520px) { .facts th { width: 42%; padding-right: 12px; } }
</style></head><body>
<div class="brand"><b>MP</b>MarketPro</div>
<div class="head"><div><h1>${e(doc.title)}</h1><p>${e(doc.date)}</p></div><span class="status">${e(doc.status)}</span></div>
<h2>${e(doc.receiverTitle)}</h2>
${facts(doc.receiver)}
<h2>${e(doc.payerTitle)}</h2>
${facts(doc.payer)}
<table class="lines"><thead><tr><th>${e(doc.serviceTitle)}</th><th class="num">${e(doc.amountTitle)}</th></tr></thead><tbody>
<tr><td>${e(doc.service)}<br>${e(doc.details)}</td><td class="num">${e(doc.total)}</td></tr>
<tr class="total"><td>${e(doc.toPay)}</td><td class="num">${e(doc.total)}</td></tr></tbody></table>
${doc.open ? `<div class="purpose">${e(doc.purposeTitle)}<b>${e(doc.billNo)}</b><p>${e(doc.purposeHint)} ${e(doc.validUntil)}</p></div>` : ""}
${doc.terms ? `<p class="terms">${e(doc.terms)}</p>` : ""}
<div class="buttons"><a href="?no=${e(doc.billNo)}&amp;lang=${doc.locale}&amp;format=pdf" download>${t("invoice.pdf")}</a><button type="button" onclick="print()">${t("invoice.print")}</button></div>
<p class="foot">${e(doc.footer)}</p>
</body></html>`;
}
