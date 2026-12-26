import { LEGAL, planSeatLimit, type PlanId } from "./legal-config";
import type { Subscription, SubscriptionStatus } from "./types";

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

export function planPrice(planId: PlanId): number {
  const known = LEGAL.plans[planId as keyof typeof LEGAL.plans];
  return known?.priceAmd ?? LEGAL.plans.start.priceAmd;
}

export function isPlanId(value: string): value is PlanId {
  return Boolean(value && /^[a-z0-9_-]{2,32}$/i.test(value));
}

export function seatLimitForPlan(planId: PlanId): number {
  return planSeatLimit(planId);
}
