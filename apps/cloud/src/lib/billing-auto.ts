import { formatAmdAmount } from "@marketpro/shared";
import { evaluateSubscription, termLabel } from "./billing";
import { companyBank, companyName, type SiteContacts } from "./contacts";
import { ensureInvoice, setStoreStatus } from "./domain";
import { formatDay } from "./format";
import { appUrl } from "./google-oauth";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { idramConfig } from "./idram";
import { LEGAL } from "./legal-config";
import { mailConfigured, sendMail } from "./mailer";
import { readDb } from "./persistence";
import { readSetting, writeSetting } from "./platform-settings";
import { promoEnd, quote } from "./offer";
import { yearOffer } from "./offer-store";
import { siteContacts } from "./site-contacts";
import { notifyInvoice } from "./telegram-invoices";
import { notifyOwner } from "./telegram-bot";
import type { Invoice, Subscription } from "./types";

/**
 * Счета без участия человека: за несколько дней до конца срока магазин получает счёт в кабинете и на почту,
 * владелец платформы узнаёт о нём в Telegram. Оплата через Idram открывает доступ сразу, перевод на счёт
 * подтверждает владелец одной кнопкой. Включается в /admin/settings после проверки реквизитов.
 */
export const INVOICE_DAYS = 5;
/** Давно брошенным магазинам ни счетов, ни писем. */
const FORGET_DAYS = 30;
const DAY = 86_400_000;
const MAIL_TRIES = 3;

const AUTO_KEY = "billing-auto";
const NOTICES_KEY = "billing-notices";

export interface BillingAuto {
  enabled: boolean;
  /** Закрывать кабинет, если счёт не оплачен и льготные дни прошли. Продажи на кассе это не останавливает. */
  suspend: boolean;
}

export async function billingAuto(): Promise<BillingAuto> {
  return { enabled: false, suspend: false, ...((await readSetting<Partial<BillingAuto>>(AUTO_KEY)) ?? {}) };
}

export async function saveBillingAuto(patch: Partial<Record<keyof BillingAuto, unknown>>): Promise<BillingAuto> {
  const next = await billingAuto();
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  if (typeof patch.suspend === "boolean") next.suspend = patch.suspend;
  await writeSetting(AUTO_KEY, next);
  return next;
}

/** Конец оплаченного срока или пробного периода. */
export function periodEnd(sub: Subscription): number {
  return Date.parse(sub.status === "trial" ? sub.trialEndsAt : sub.currentPeriodEnd);
}

/** Письмо зависит от того, сколько осталось: счёт заранее, последний день, льготные дни, доступ закрыт. */
export type NoticeStage = "invoice" | "last" | "grace" | "closed";

export function noticeStage(leftMs: number): Exclude<NoticeStage, "closed"> | null {
  if (leftMs > INVOICE_DAYS * DAY) return null;
  if (leftMs > DAY) return "invoice";
  if (leftMs > 0) return "last";
  return leftMs > -LEGAL.graceDays * DAY ? "grace" : null;
}

interface Notice {
  /** Конец срока, к которому относятся письма: после оплаты он меняется, и всё начинается заново. */
  end: string;
  sent: NoticeStage[];
  tries: number;
}

export function renderInvoiceMail(stage: NoticeStage, input: { invoice: Invoice; storeName: string; planHy: string; planRu: string; end: number; contacts: SiteContacts; idram: boolean; year?: { amountAmd: number; fullAmd: number; until: number } | null }) {
  const { invoice, storeName, end, contacts } = input;
  const date = (ms: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Yerevan", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(ms));
  const part = (locale: Locale) => {
    const t = (key: CloudI18nKey) => ct(locale, key);
    return [
      `${storeName}. ${t(`mail.${stage}` as CloudI18nKey)}`.replace("{date}", date(end)).replace("{grace}", date(end + LEGAL.graceDays * DAY)),
      "",
      `${t("mail.bill")} ${invoice.billNo}`,
      `${t("billing.plan")}: ${locale === "hy" ? input.planHy : input.planRu}`,
      `${t("billing.term")}: ${termLabel(invoice.months, t)}${invoice.extraTills ? `, ${t("billing.extraTills")}: ${invoice.extraTills}` : ""}`,
      `${t("hero.total")}: ${formatAmdAmount(invoice.amountAmd)} ${t("common.amd")}`,
      `${t("billing.receiver")}: ${companyName(contacts, locale)}, ${t("contacts.tin")} ${contacts.tin}`,
      `${t("billing.account")}: ${contacts.bankAccount}, ${companyBank(contacts, locale)}`,
      t("billing.invoiceHint"),
      ...(input.year ? ["", t("mail.promo").replace("{date}", formatDay(input.year.until, locale)).replace("{price}", formatAmdAmount(input.year.amountAmd)).replace("{full}", formatAmdAmount(input.year.fullAmd))] : []),
      "",
      `${t(input.idram ? "mail.payOnline" : "mail.open")}: ${appUrl().replace(/\/+$/, "")}/app/billing`,
    ].join("\n");
  };
  return {
    subject: `MarketPro: ${ct("hy", "mail.bill")} ${invoice.billNo} / ${ct("ru", "mail.bill")} ${invoice.billNo}`,
    text: `${part("hy")}\n\n— — —\n\n${part("ru")}\n\nMarketPro · ${contacts.supportEmail || contacts.email}`,
  };
}

export interface CycleResult {
  invoiced: number;
  mailed: number;
  suspended: number;
}

let running = false;

/** Один проход. Безопасно запускать сколько угодно раз: счёт и каждое письмо появляются один раз за срок. */
export async function runBillingCycle(now = Date.now()): Promise<CycleResult> {
  const result: CycleResult = { invoiced: 0, mailed: 0, suspended: 0 };
  const auto = await billingAuto();
  if (!auto.enabled || running) return result;
  running = true;
  try {
    const db = await readDb({ everyone: true });
    const notices = { ...((await readSetting<Record<string, Notice>>(NOTICES_KEY)) ?? {}) };
    const contacts = await siteContacts();
    const idram = (await idramConfig()).enabled;
    const canMail = mailConfigured();
    const offer = await yearOffer();
    let dirty = false;

    for (const sub of db.subscriptions) {
      const store = db.stores.find((s) => s.organizationId === sub.organizationId);
      const plan = db.tariffPlans.find((p) => p.code === sub.planId && p.isActive);
      // приостановленный магазин закрыт решением человека или уже за неоплату: счёт у него есть
      if (!store || store.status === "suspended" || !plan || plan.priceAmd <= 0) continue;
      const end = periodEnd(sub);
      const left = end - now;
      if (!Number.isFinite(end) || left > INVOICE_DAYS * DAY || left < -FORGET_DAYS * DAY) continue;

      const { invoice, created } = await ensureInvoice(sub.organizationId, plan.code);
      if (created) {
        result.invoiced += 1;
        await notifyInvoice(invoice, store.name);
      }

      const key = sub.organizationId;
      const endIso = new Date(end).toISOString();
      let notice = notices[key];
      if (!notice || notice.end !== endIso) {
        notice = { end: endIso, sent: [], tries: 0 };
        notices[key] = notice;
        dirty = true;
      }

      let stage: NoticeStage | null = noticeStage(left);
      // закрываем только того, кто получил счёт и имел льготные дни, даже если автосчета включили сегодня
      const warned = Date.parse(invoice.createdAt) <= now - LEGAL.graceDays * DAY;
      if (auto.suspend && warned && evaluateSubscription(sub, new Date(now)).status === "expired") {
        for (const s of db.stores) if (s.organizationId === sub.organizationId) await setStoreStatus(s.id, "suspended");
        result.suspended += 1;
        stage = "closed";
        await notifyOwner((t) => `⛔ ${t("bot.closed")}\n${store.name}\n№ ${invoice.billNo}`, "invoice");
      }

      const owner = db.users.find((u) => u.storeId === store.id && u.role === "owner");
      // пока идёт акция, письмо со счётом за месяц напоминает и о годе
      const year = invoice.months === 1 ? quote(plan, 12, invoice.extraTills, offer, now) : null;
      if (!stage || !canMail || !owner?.email || notice.sent.includes(stage) || notice.tries >= MAIL_TRIES) continue;
      try {
        await sendMail({ to: owner.email, ...renderInvoiceMail(stage, { invoice, storeName: store.name, planHy: plan.nameHy, planRu: plan.nameRu, end, contacts, idram, year: year?.promo ? { ...year, until: promoEnd(offer) } : null }) });
        notices[key] = { ...notice, sent: [...notice.sent, stage], tries: 0 };
        result.mailed += 1;
      } catch (error) {
        // следующий проход попробует снова, но не бесконечно: адрес может не существовать
        notices[key] = { ...notice, tries: notice.tries + 1 };
        console.error("billing mail failed", (error as Error).message);
      }
      dirty = true;
    }

    // записи закрытых организаций и прошлых сроков не копятся
    for (const key of Object.keys(notices)) {
      if (Date.parse(notices[key]!.end) < now - (FORGET_DAYS + 5) * DAY) {
        delete notices[key];
        dirty = true;
      }
    }
    if (dirty) await writeSetting(NOTICES_KEY, notices);
    return result;
  } finally {
    running = false;
  }
}

const HOUR = 3_600_000;

/** Запускается вместе с сайтом: первый проход через минуту, дальше раз в час. */
export function startBillingSchedule(): void {
  const scope = globalThis as { __mpBilling?: boolean };
  if (scope.__mpBilling) return;
  scope.__mpBilling = true;
  const tick = () => void runBillingCycle().catch((error: Error) => console.error("billing cycle failed", error.message));
  setTimeout(tick, 60_000).unref();
  setInterval(tick, HOUR).unref();
}
