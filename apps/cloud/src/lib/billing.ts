import type { CloudI18nKey } from "./i18n";
import { formatDate } from "./format";
import { LEGAL, planSeatLimit, type PlanId } from "./legal-config";
import { periodDays } from "./offer";
import type { Invoice, Subscription, SubscriptionStatus } from "./types";

export function addDays(iso: string, days: number): string {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString();
}

export function evaluateSubscription(sub: Subscription, now = new Date()): Subscription {
  const nowMs = now.getTime();
  const periodEnd = new Date(sub.currentPeriodEnd).getTime();
  const trialEnd = new Date(sub.trialEndsAt).getTime();
  let status: SubscriptionStatus = sub.status;

  if (sub.status === "trial") {
    if (nowMs <= trialEnd) status = "trial";
    else if (nowMs <= trialEnd + LEGAL.graceDays * 86400000) status = "grace";
    else status = "expired";
  } else if (sub.status === "active" || sub.status === "grace") {
    if (nowMs <= periodEnd) status = "active";
    else if (nowMs <= periodEnd + LEGAL.graceDays * 86400000) status = "grace";
    else status = "expired";
  }

  const graceEndsAt =
    status === "grace"
      ? addDays(sub.status === "trial" ? sub.trialEndsAt : sub.currentPeriodEnd, LEGAL.graceDays)
      : sub.graceEndsAt;

  return { ...sub, status, graceEndsAt };
}

export function isPlanId(value: string): value is PlanId {
  return Boolean(value && /^[a-z0-9_-]{2,32}$/i.test(value));
}

export function seatLimitForPlan(planId: PlanId): number {
  return planSeatLimit(planId);
}

/** Счёт по акции, срок которого вышел, показывается отменённым, даже если его ещё не убрали из открытых. */
export function shownInvoice(invoice: Invoice, now = Date.now()): Invoice {
  const late = invoice.status === "pending" && invoice.validUntil && Date.parse(invoice.validUntil) < now;
  return late ? { ...invoice, status: "cancelled" } : invoice;
}

/** Срок счёта словами: «1 год (365 дней)». */
export function termLabel(months: number, t: (key: CloudI18nKey) => string): string {
  if (months === 1) return t("billing.term1");
  if (months === 12) return t("billing.term12");
  return `${months} ${t("billing.termN")}`;
}

/** Оплаченный срок счёта: 31.12.2026 – 30.01.2027. У открытых и старых счетов его нет. */
export function paidPeriod(invoice: Pick<Invoice, "status" | "startsAt" | "months">): string | null {
  if (invoice.status !== "paid" || !invoice.startsAt) return null;
  return `${formatDate(invoice.startsAt)} – ${formatDate(addDays(invoice.startsAt, periodDays(invoice.months)))}`;
}

/** Конец оплаченного срока или пробного периода. */
export function periodEnd(sub: Subscription): number {
  return Date.parse(sub.status === "trial" ? sub.trialEndsAt : sub.currentPeriodEnd);
}
