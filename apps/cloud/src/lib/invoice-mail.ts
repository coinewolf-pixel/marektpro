import { formatAmdAmount } from "@marketpro/shared";
import { listTariffPlans } from "./admin";
import { paidPeriod, periodEnd, termLabel } from "./billing";
import { companyBank, companyName, type SiteContacts } from "./contacts";
import { DomainError } from "./domain-error";
import { getInvoiceByBillNo, getStore } from "./domain";
import { formatDate, formatDay } from "./format";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { idramConfig } from "./idram";
import { invoiceDoc } from "./invoice-doc";
import { invoicePdf } from "./invoice-pdf";
import { LEGAL } from "./legal-config";
import { brandMail, mailLocales, type MailPart } from "./mail-layout";
import { siteUrl } from "./site-url";
import { mailConfigured, sendMail } from "./mailer";
import { readDb } from "./persistence";
import { siteContacts } from "./site-contacts";
import type { Invoice, Store, User } from "./types";

/** Заказ принят, счёт заранее, последний день, льготные дни, доступ закрыт, оплачено. */
export type MailStage = "order" | "invoice" | "last" | "grace" | "closed" | "paid";

export interface InvoiceMail {
  invoice: Invoice;
  store: Pick<Store, "name" | "publicId">;
  owner: Pick<User, "name" | "locale">;
  planHy: string;
  planRu: string;
  end: number;
  contacts: SiteContacts;
  idram: boolean;
  year?: { amountAmd: number; fullAmd: number; until: number } | null;
}

/** Обращение по имени и магазину. Если владелец не назвал себя, имя совпадает с магазином и второй раз не пишется. */
export function greeting(locale: Locale, owner: string, store: string): string {
  const name = owner.trim() && owner.trim() !== store.trim() ? `${owner.trim()} (${store.trim()})` : store.trim();
  return ct(locale, "mail.hello").replace("{name}", name);
}

export function renderInvoiceMail(stage: MailStage, input: InvoiceMail) {
  const { invoice, store, owner, end, contacts } = input;
  const paid = stage === "paid";
  const locales = mailLocales(owner.locale);
  const period = paidPeriod(invoice);
  const part = (locale: Locale): MailPart => {
    const t = (key: CloudI18nKey) => ct(locale, key);
    const day = (ms: number) => formatDate(new Date(ms).toISOString());
    const amount = `${formatAmdAmount(invoice.amountAmd)} ${t("common.amd")}`;
    const lead = t(`mail.${stage}`).replace("{date}", day(end)).replace("{grace}", day(end + LEGAL.graceDays * 86_400_000));
    const promo = input.year
      ? t("mail.promo").replace("{date}", formatDay(input.year.until, locale)).replace("{price}", formatAmdAmount(input.year.amountAmd)).replace("{full}", formatAmdAmount(input.year.fullAmd))
      : "";
    return {
      locale,
      greeting: greeting(locale, owner.name, store.name),
      text: [lead],
      factsTitle: t(paid ? "mail.paidDetails" : "mail.details"),
      facts: [
        [t("mail.billNo"), invoice.billNo],
        [t("billing.date"), day(Date.parse(invoice.paidAt ?? invoice.createdAt))],
        [t("invoice.store"), `${store.name} (${store.publicId})`],
        [t("billing.plan"), locale === "hy" ? input.planHy : input.planRu],
        [t("billing.term"), termLabel(invoice.months, t)],
        ...(period ? [[t("mail.period"), period] as [string, string]] : []),
        ...(invoice.extraTills ? [[t("billing.extraTills"), String(invoice.extraTills)] as [string, string]] : []),
        ...(paid
          ? []
          : ([
              [t("billing.receiver"), `${companyName(contacts, locale)}, ${t("contacts.tin")} ${contacts.tin}`],
              [t("billing.account"), `${contacts.bankAccount}, ${companyBank(contacts, locale)}`],
            ] as Array<[string, string]>)),
      ],
      total: [t(paid ? "mail.paidTotal" : "invoice.toPay"), amount],
      ...(paid
        ? {}
        : {
            purpose: {
              label: t("invoice.purpose"),
              value: invoice.billNo,
              hint: [t("invoice.purposeHint"), invoice.validUntil ? `${t("billing.payUntil")} ${day(Date.parse(invoice.validUntil))}.` : ""].filter(Boolean).join(" "),
            },
          }),
      button: { label: t(input.idram && !paid ? "mail.payOnline" : "mail.open"), url: siteUrl("/app/billing") },
      after: [
        promo,
        t(paid ? "mail.pdfPaid" : "mail.pdf"),
        invoice.months === 12 && invoice.amountAmd > 0 ? t("billing.yearQuit") : "",
        t("mail.questions"),
        t("mail.regards"),
      ].filter(Boolean),
    };
  };
  const title: CloudI18nKey = paid ? "mail.paidTitle" : stage === "order" ? "mail.orderTitle" : "mail.bill";
  return brandMail(
    {
      subject: `MarketPro: ${locales.map((locale) => `${ct(locale, title)} ${invoice.billNo}`).join(" / ")}`,
      preview: `${formatAmdAmount(invoice.amountAmd)} ֏ · ${store.name}`,
      parts: locales.map(part),
    },
    contacts
  );
}

/** Письмо с тем же счётом в PDF. */
export async function sendInvoiceMail(to: string, stage: MailStage, input: InvoiceMail): Promise<void> {
  const content = await invoicePdf(await invoiceDoc(input.invoice, input.owner.locale ?? "hy"));
  await sendMail({ to, ...renderInvoiceMail(stage, input), attachments: [{ filename: `MarketPro-${input.invoice.billNo}.pdf`, contentType: "application/pdf", content }] });
}

/**
 * Отправляет магазину его счёт: открытый с реквизитами, оплаченный как подтверждение, только что выбранный
 * в кабинете как принятый заказ. Возвращает адрес получателя.
 */
export async function mailInvoice(billNo: string, ordered = false): Promise<string> {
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
  const stage: MailStage = invoice.status === "paid" ? "paid" : ordered ? "order" : end > Date.now() ? "invoice" : "grace";
  try {
    await sendInvoiceMail(owner.email, stage, {
      invoice,
      store: { name: store?.name ?? "", publicId: store?.publicId ?? "" },
      owner,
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
