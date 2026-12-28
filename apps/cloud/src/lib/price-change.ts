import type { TariffPlan } from "./types";

/**
 * Повышение цены тарифа или доплаты за кассу. Магазины узнают о нём заранее, поэтому новая цена сначала
 * только объявляется, а действовать начинает в полночь по Еревану не раньше чем через 14 дней.
 * Снижение действует сразу: ждать его незачем.
 */
export const NOTICE_DAYS = 14;

const DAY = 86_400_000;
const YEREVAN_MS = 4 * 3_600_000;

export function raiseDate(now = Date.now()): string {
  const local = now + NOTICE_DAYS * DAY + YEREVAN_MS;
  return new Date(Math.ceil(local / DAY) * DAY - YEREVAN_MS).toISOString();
}

type Priced = Pick<TariffPlan, "priceAmd" | "extraTillAmd" | "nextPriceAmd" | "nextExtraTillAmd" | "nextPriceAt">;

/** День настал: объявленная цена становится обычной. */
export function applyDueRaise(plan: Priced & { updatedAt?: string }, now = Date.now()): void {
  if (!plan.nextPriceAt || Date.parse(plan.nextPriceAt) > now) return;
  plan.priceAmd = plan.nextPriceAmd ?? plan.priceAmd;
  plan.extraTillAmd = plan.nextExtraTillAmd ?? plan.extraTillAmd;
  // дата в оферте: с этого дня в ней другая цена
  if (plan.updatedAt !== undefined && plan.updatedAt < plan.nextPriceAt) plan.updatedAt = plan.nextPriceAt;
  cancelRaise(plan);
}

export function cancelRaise(plan: Priced): void {
  plan.nextPriceAmd = null;
  plan.nextExtraTillAmd = null;
  plan.nextPriceAt = null;
}

/** Новая цена из админки. Поле, которое не меняли, остаётся с уже объявленным повышением. */
export function changePrice(plan: Priced, input: { priceAmd: number; extraTillAmd?: number }, now = Date.now()): void {
  let raised = false;
  if (input.priceAmd < plan.priceAmd) {
    plan.priceAmd = input.priceAmd;
    plan.nextPriceAmd = null;
  } else if (input.priceAmd > plan.priceAmd && input.priceAmd !== plan.nextPriceAmd) {
    plan.nextPriceAmd = input.priceAmd;
    raised = true;
  }
  const extra = input.extraTillAmd ?? plan.extraTillAmd;
  // раньше кассу добавить было нельзя: новая возможность никому не дорожает
  if (extra < plan.extraTillAmd || plan.extraTillAmd === 0) {
    plan.extraTillAmd = extra;
    plan.nextExtraTillAmd = null;
  } else if (extra > plan.extraTillAmd && extra !== plan.nextExtraTillAmd) {
    plan.nextExtraTillAmd = extra;
    raised = true;
  }
  if (raised) plan.nextPriceAt = raiseDate(now);
  if (plan.nextPriceAmd === null && plan.nextExtraTillAmd === null) plan.nextPriceAt = null;
}

/** Сколько магазин с этими кассами платит в месяц сейчас и после повышения; `null`: для него ничего не дорожает. */
export function raiseFor(plan: Priced, extraTills: number, now = Date.now()): { at: string; oldAmd: number; newAmd: number } | null {
  if (!plan.nextPriceAt || Date.parse(plan.nextPriceAt) <= now) return null;
  const oldAmd = plan.priceAmd + plan.extraTillAmd * extraTills;
  const newAmd = (plan.nextPriceAmd ?? plan.priceAmd) + (plan.nextExtraTillAmd ?? plan.extraTillAmd) * extraTills;
  return newAmd > oldAmd ? { at: plan.nextPriceAt, oldAmd, newAmd } : null;
}
