/**
 * Сколько стоит подписка: месяц, год, дополнительные кассы и акция. Одни и те же формулы считают цену
 * на сайте, в кабинете, в счёте и в админке, поэтому цифры не расходятся.
 */
const DAY = 86_400_000;

export interface YearOffer {
  /** За год платят столько месяцев из двенадцати. */
  yearMonths: number;
  promo: {
    enabled: boolean;
    /** Скидка от цены двенадцати месяцев. */
    percent: number;
    /** Последний день акции по Еревану, ГГГГ-ММ-ДД. */
    until: string;
  };
}

export const DEFAULT_OFFER: YearOffer = { yearMonths: 10, promo: { enabled: true, percent: 30, until: "2027-01-13" } };

/** Перевод идёт до трёх дней: счёт, выписанный в последний день акции, ещё можно оплатить. */
export const PROMO_PAY_DAYS = 3;

/** Сроки, которые магазин выбирает сам. */
export const PAY_MONTHS = [1, 12] as const;

/** Месяц считается за 30 дней, год за 365. */
export function periodDays(months: number): number {
  return months % 12 === 0 ? (months / 12) * 365 : months * 30;
}

/** Конец последнего дня акции в Ереване (UTC+4 круглый год). */
export function promoEnd(offer: YearOffer): number {
  return Date.parse(`${offer.promo.until}T23:59:59.999+04:00`);
}

export function promoActive(offer: YearOffer, now = Date.now()): boolean {
  return offer.promo.enabled && offer.promo.percent > 0 && now <= promoEnd(offer);
}

export interface PlanPrice {
  priceAmd: number;
  /** Цена каждой кассы сверх тарифа в месяц; 0: добавить кассу нельзя. */
  extraTillAmd: number;
}

export interface Quote {
  /** Сколько стоит месяц с этими кассами. */
  monthlyAmd: number;
  /** Все месяцы по обычной цене. */
  fullAmd: number;
  amountAmd: number;
  savedAmd: number;
  promo: boolean;
  /** До какого времени можно оплатить счёт по этой цене; `null`: без срока. */
  validUntil: string | null;
}

/** Круглая сумма вниз: скидка от этого только больше обещанной. */
function roundDown(amd: number): number {
  const step = amd >= 20_000 ? 1000 : 100;
  return amd < step ? Math.floor(amd) : Math.floor(amd / step) * step;
}

export function quote(plan: PlanPrice, months: number, extraTills: number, offer: YearOffer, now = Date.now()): Quote {
  const monthlyAmd = plan.priceAmd + plan.extraTillAmd * extraTills;
  const fullAmd = monthlyAmd * months;
  if (months !== 12) return { monthlyAmd, fullAmd, amountAmd: fullAmd, savedAmd: 0, promo: false, validUntil: null };
  const usual = monthlyAmd * offer.yearMonths;
  const sale = promoActive(offer, now) ? roundDown((fullAmd * (100 - offer.promo.percent)) / 100) : usual;
  // акция не может стоить дороже обычной годовой цены
  const promo = sale < usual;
  const amountAmd = promo ? sale : usual;
  return {
    monthlyAmd,
    fullAmd,
    amountAmd,
    savedAmd: fullAmd - amountAmd,
    promo,
    validUntil: promo ? new Date(promoEnd(offer) + PROMO_PAY_DAYS * DAY).toISOString() : null,
  };
}

export interface YearRefund {
  /** Начатый месяц считается полным. */
  usedMonths: number;
  usedAmd: number;
  refundAmd: number;
}

/**
 * Отказ от года раньше срока. Скидка дана за весь год, поэтому прошедшие месяцы считаются по обычной
 * месячной цене, а остаток возвращается. Доплачивать магазин не должен никогда.
 */
export function yearRefund(year: { paidAmd: number; monthlyAmd: number; startsAt: string }, now = Date.now()): YearRefund {
  const passed = now - Date.parse(year.startsAt);
  const usedMonths = passed < 0 ? 0 : Math.min(12, Math.floor(passed / (periodDays(1) * DAY)) + 1);
  const usedAmd = usedMonths * year.monthlyAmd;
  return { usedMonths, usedAmd, refundAmd: Math.max(0, year.paidAmd - usedAmd) };
}

/** Сколько это в день: год делится на 365 дней. */
export function perDayAmd(amountAmd: number, months: number): number {
  return Math.round(amountAmd / periodDays(months));
}

export function offerIssue(offer: YearOffer): boolean {
  const { yearMonths, promo } = offer;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(promo.until) && Number.isFinite(promoEnd(offer)) && new Date(`${promo.until}T00:00:00Z`).toISOString().startsWith(promo.until);
  return !Number.isInteger(yearMonths) || yearMonths < 1 || yearMonths > 12 || !Number.isInteger(promo.percent) || promo.percent < 1 || promo.percent > 90 || !day;
}

/** То, что видит сайт: закончившаяся или выключенная акция на нём не упоминается. */
export function publicOffer(offer: YearOffer, now = Date.now()): YearOffer {
  return promoActive(offer, now) ? offer : { ...offer, promo: { ...offer.promo, enabled: false } };
}
