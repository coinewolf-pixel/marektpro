import type { TillAccess } from "@marketpro/shared";
import { addDays } from "./billing";
import { billingAuto } from "./billing-auto";
import { billingReminder } from "./domain";
import { LEGAL } from "./legal-config";

/** Каждая касса спрашивает раз в 15 секунд: про тех, кому платить рано, минуту помним. После оплаты ответ всегда свежий. */
const TTL_MS = 60_000;
const quiet = new Map<string, number>();

/** Что касса показывает об оплате. О закрытом магазине она узнаёт из отказа, а не отсюда. */
export async function tillAccess(organizationId: string, now = Date.now()): Promise<TillAccess | null> {
  const auto = await billingAuto();
  if (!auto.enabled) return null;
  if (now - (quiet.get(organizationId) ?? 0) < TTL_MS) return null;
  const due = await billingReminder(organizationId);
  if (!due) {
    quiet.set(organizationId, now);
    return null;
  }
  // закрывается только тот, у кого было время на оплату счёта
  const from = due.billedAt && due.billedAt > due.endsAt ? due.billedAt : due.endsAt;
  return { state: due.status === "trial" || due.status === "active" ? "soon" : "grace", until: due.endsAt, closesAt: auto.suspend ? addDays(from, LEGAL.graceDays) : null, billNo: due.billNo };
}
