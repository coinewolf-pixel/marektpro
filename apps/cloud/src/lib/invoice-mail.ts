import { formatAmdAmount } from "@marketpro/shared";
import { listTariffPlans } from "./admin";
import { periodEnd, termLabel } from "./billing";
import { companyBank, companyName, type SiteContacts } from "./contacts";
import { DomainError } from "./domain-error";
import { getInvoiceByBillNo, getStore } from "./domain";
import { formatDay } from "./format";
import { appUrl } from "./google-oauth";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { idramConfig } from "./idram";
import { invoiceDoc } from "./invoice-doc";
import { invoicePdf } from "./invoice-pdf";
import { LEGAL } from "./legal-config";
import { mailConfigured, sendMail } from "./mailer";
import { readDb } from "./persistence";
import { siteContacts } from "./site-contacts";
import type { Invoice } from "./types";

/** Счёт заранее, последний день, льготные дни, доступ закрыт, оплачено. */
export type MailStage = "invoice" | "last" | "grace" | "closed" | "paid";

export interface InvoiceMail {
  invoice: Invoice;
  storeName: string;
  planHy: string;
  planRu: string;
  end: number;
  contacts: SiteContacts;
  idram: boolean;
  year?: { amountAmd: number; fullAmd: number; until: number } | null;
}

export function renderInvoiceMail(stage: MailStage, input: InvoiceMail) {
  const { invoice, storeName, end, contacts } = input;
  const paid = stage === "paid";
  const date = (ms: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Yerevan", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ms));
  const part = (locale: Locale) => {
    const t = (key: CloudI18nKey) => ct(locale, key);
    return [
      `${storeName}. ${t(`mail.${stage}` as CloudI18nKey)}`.replace("{date}", date(end)).replace("{grace}", date(end + LEGAL.graceDays * 86_400_000)),
      "",
      `${t("mail.bill")} ${invoice.billNo}`,
      `${t("billing.plan")}: ${locale === "hy" ? input.planHy : input.planRu}`,
      `${t("billing.term")}: ${termLabel(invoice.months, t)}${invoice.extraTills ? `, ${t("billing.extraTills")}: ${invoice.extraTills}` : ""}`,
      `${t("hero.total")}: ${formatAmdAmount(invoice.amountAmd)} ${t("common.amd")}`,
      ...(paid
        ? []
        : [
            `${t("billing.receiver")}: ${companyName(contacts, locale)}, ${t("contacts.tin")} ${contacts.tin}`,
            `${t("billing.account")}: ${contacts.bankAccount}, ${companyBank(contacts, locale)}`,
            `${t("invoice.purpose")}: ${invoice.billNo}`,
            t("invoice.purposeHint"),
          ]),
      ...(input.year ? ["", t("mail.promo").replace("{date}", formatDay(input.year.until, locale)).replace("{price}", formatAmdAmount(input.year.amountAmd)).replace("{full}", formatAmdAmount(input.year.fullAmd))] : []),
      "",
      `${t(input.idram && !paid ? "mail.payOnline" : "mail.open")}: ${appUrl().replace(/\/+$/, "")}/app/billing`,
    ].join("\n");
  };
  const title: CloudI18nKey = paid ? "mail.paidTitle" : "mail.bill";
  return {
    subject: `MarketPro: ${ct("hy", title)} ${invoice.billNo} / ${ct("ru", title)} ${invoice.billNo}`,
    text: `${part("hy")}\n\n— — —\n\n${part("ru")}\n\nMarketPro · ${contacts.supportEmail || contacts.email}`,
  };
}

/** Письмо с тем же счётом в PDF. */
export async function sendInvoiceMail(to: string, stage: MailStage, input: InvoiceMail): Promise<void> {
  const content = await invoicePdf(await invoiceDoc(input.invoice, "hy"));
  await sendMail({ to, ...renderInvoiceMail(stage, input), attachments: [{ filename: `MarketPro-${input.invoice.billNo}.pdf`, contentType: "application/pdf", content }] });
}

/** Отправляет магазину его счёт: открытый с реквизитами, оплаченный как подтверждение. Возвращает адрес получателя. */
export async function mailInvoice(billNo: string): Promise<string> {
  const invoice = await getInvoiceByBillNo(billNo);
  if (!invoice || invoice.status === "cancelled") throw new DomainError("invoice_missing", 404);
  if (!(await mailConfigured())) throw new DomainError("mail_off", 409);
  const db = await readDb({ organization: invoice.organizationId });
  const owner = db.users.find((u) => u.storeId === invoice.storeId && u.role === "owner");
  if (!owner?.email) throw new DomainError("mail_no_address", 409);
  const [store, plans, contacts, idram] = await Promise.all([getStore(invoice.storeId), listTariffPlans(), siteContacts(), idramConfig()]);
  const plan = plans.find((p) => p.code === invoice.planId);
  const sub = db.subscriptions.find((s) => s.organizationId === invoice.organizationId);
  const end = sub ? periodEnd(sub) : Date.now();
  const stage: MailStage = invoice.status === "paid" ? "paid" : end > Date.now() ? "invoice" : "grace";
  try {
    await sendInvoiceMail(owner.email, stage, {
      invoice,
      storeName: store?.name ?? "",
      planHy: plan?.nameHy ?? invoice.planId,
      planRu: plan?.nameRu ?? invoice.planId,
      end,
      contacts,
      idram: idram.enabled,
    });
  } catch (error) {
    console.error("invoice mail failed", (error as Error).message);
    throw new DomainError("mail_failed", 502);
  }
  return owner.email;
}
