import { evaluateSubscription, periodEnd } from "./billing";
import { ensureInvoice, setStoreStatus } from "./domain";
import { idramConfig } from "./idram";
import { sendInvoiceMail, type MailStage } from "./invoice-mail";
import { LEGAL } from "./legal-config";
import { sendDueLetters } from "./letters";
import { announceLetters } from "./mail-inbox";
import { mailConfigured } from "./mailer";
import { readDb } from "./persistence";
import { readSetting, writeSetting } from "./platform-settings";
import { promoEnd, quote } from "./offer";
import { sendPriceNotices } from "./price-notices";
import { yearOffer } from "./offer-store";
import { siteContacts } from "./site-contacts";
import { notifyInvoice } from "./telegram-invoices";
import { notifyOwner } from "./telegram-bot";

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

/** Письмо зависит от того, сколько осталось: счёт заранее, последний день, льготные дни, доступ закрыт. */
export type NoticeStage = Exclude<MailStage, "paid">;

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
    const canMail = await mailConfigured();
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
      // магазин отказался и получил деньги назад: новых счетов и напоминаний ему не шлём
      const own = db.invoices.filter((i) => i.organizationId === sub.organizationId);
      const quit = own.reduce((last, i) => (i.refundedAt && i.refundedAt > last ? i.refundedAt : last), "");
      if (quit && !own.some((i) => i.paidAt && i.paidAt > quit)) continue;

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
        await sendInvoiceMail(owner.email, stage, { invoice, store, owner, planHy: plan.nameHy, planRu: plan.nameRu, end, contacts, idram, year: year?.promo ? { ...year, until: promoEnd(offer) } : null });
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
  const tick = () => {
    void runBillingCycle().catch((error: Error) => console.error("billing cycle failed", error.message));
    void sendPriceNotices().catch((error: Error) => console.error("price notices failed", error.message));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, HOUR).unref();
  setInterval(() => void sendDueLetters().catch((error: Error) => console.error("letters failed", error.message)), 60_000).unref();
  // пять минут: быстрее, чем человек начнёт звонить, и незаметно для почтового сервера
  setInterval(() => void announceLetters().catch((error: Error) => console.error("letters check failed", error.message)), 5 * 60_000).unref();
}
