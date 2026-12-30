"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { DEFAULT_OFFER, perDayAmd, promoActive, quote, type YearOffer } from "@/lib/offer";
import { formatDay } from "@/lib/format";
import { NOTICE_DAYS, raiseFor } from "@/lib/price-change";
import { Icon } from "./Icon";
import { useLocale } from "./LocaleProvider";
import { SupportButton } from "./SupportButton";

export interface PublicPlan {
  code: string;
  nameHy: string;
  nameRu: string;
  priceAmd: number;
  maxBranches: number;
  maxTerminals: number;
  extraTillAmd: number;
  nextPriceAmd: number | null;
  nextExtraTillAmd: number | null;
  nextPriceAt: string | null;
}

/** Что выбрано на карточке: срок и кассы сверх тарифа. */
export interface PlanChoice {
  months: number;
  extraTills: number;
}

const MAX_EXTRA = 20;

/** Тарифы как они есть в базе. Цену считает та же формула, что и счёт, поэтому суммы всегда совпадают. */
export function PlanCards({ plans, offer = DEFAULT_OFFER, current, currentExtra = 0, festive = false, action }: {
  plans: PublicPlan[];
  /** Праздничный вид: пока идёт акция, цена за год выглядит как на новогоднем ценнике. */
  festive?: boolean;
  offer?: YearOffer;
  current?: string;
  currentExtra?: number;
  action: (plan: PublicPlan, choice: PlanChoice) => ReactNode;
}) {
  const { t, locale } = useLocale();
  const sale = promoActive(offer);
  const [months, setMonths] = useState<1 | 12>(sale ? 12 : 1);
  const [extras, setExtras] = useState<Record<string, number>>(current ? { [current]: currentExtra } : {});
  const amd = t("common.amd");
  const largest = Math.max(1, ...plans.map((p) => p.maxBranches));

  return (
    <div className={festive && sale ? "plans festive" : "plans"}>
      <div className="segmented plan-term" role="group" aria-label={t("billing.term")}>
        <button type="button" className={months === 1 ? "active" : ""} aria-pressed={months === 1} onClick={() => setMonths(1)}>
          {t("billing.byMonth")}
        </button>
        <button type="button" className={months === 12 ? "active" : ""} aria-pressed={months === 12} onClick={() => setMonths(12)}>
          {t("billing.byYear")} {sale ? <span className="tag ok">−{offer.promo.percent}%</span> : null}
        </button>
      </div>
      {months === 12 && !sale && offer.yearMonths < 12 ? <p className="muted">{t("billing.yearFor").replace("{n}", String(offer.yearMonths))}</p> : null}
      <div className="plan-grid">
        {plans.map((plan) => {
          const extraTills = plan.extraTillAmd > 0 ? (extras[plan.code] ?? 0) : 0;
          const price = quote(plan, months, extraTills, offer);
          const raise = raiseFor(plan, extraTills);
          const setExtra = (n: number) => setExtras({ ...extras, [plan.code]: Math.min(MAX_EXTRA, Math.max(0, n)) });
          return (
            <article className={plan.code === current ? "price current" : "price"} key={plan.code}>
              <div>{locale === "hy" ? plan.nameHy : plan.nameRu}</div>
              <strong>
                {formatAmdAmount(price.amountAmd)} {amd}
                <small> / {t(months === 12 ? "billing.year" : "billing.month")}</small>
              </strong>
              {months === 12 && price.savedAmd > 0 ? (
                <div className="price-was">
                  <s>
                    {formatAmdAmount(price.fullAmd)} {amd}
                  </s>
                  <span className="tag ok">
                    {t("billing.saved")} {formatAmdAmount(price.savedAmd)} {amd}
                  </span>
                </div>
              ) : null}
              <ul className="price-facts">
                <li>
                  <Icon name="check" size={18} /> {t("billing.tillsTotal")}: {plan.maxTerminals + extraTills}
                </li>
                <li>
                  <Icon name="check" size={18} /> {t("billing.branchesTotal")}: {plan.maxBranches}
                </li>
                {months === 12 ? (
                  <li>
                    <Icon name="check" size={18} /> {formatAmdAmount(perDayAmd(price.amountAmd, 12))} {amd} {t("billing.perDay")}
                  </li>
                ) : null}
              </ul>
              {plan.extraTillAmd > 0 ? (
                <div className="extra-till">
                  <span>
                    {t("billing.extraTill")}
                    <small>
                      +{formatAmdAmount(plan.extraTillAmd)} {amd} / {t("billing.month")}
                    </small>
                  </span>
                  <span className="stepper">
                    <button type="button" aria-label={t("billing.fewer")} disabled={extraTills === 0} onClick={() => setExtra(extraTills - 1)}>
                      <Icon name="minus" size={18} />
                    </button>
                    <output>{extraTills}</output>
                    <button type="button" aria-label={t("billing.more")} disabled={extraTills >= MAX_EXTRA} onClick={() => setExtra(extraTills + 1)}>
                      <Icon name="plus" size={18} />
                    </button>
                  </span>
                </div>
              ) : null}
              {raise ? (
                <p className="price-next">
                  {t("price.from").replace("{date}", formatDay(raise.at, locale))} {formatAmdAmount(raise.newAmd)} {amd} / {t("billing.month")}
                </p>
              ) : null}
              <div className="price-actions">{action(plan, { months, extraTills })}</div>
            </article>
          );
        })}
        <article className="price">
          <div>{t("plan.own")}</div>
          <strong>{t("plan.ownPrice")}</strong>
          <p>{t("plan.ownText").replace("{n}", String(largest))}</p>
          <div className="price-actions">
            <SupportButton className="btn btn-ghost" label={t("plan.write")} />
          </div>
        </article>
      </div>
      {months === 12 ? (
        <p className="muted small">
          {t("billing.yearQuit")} <Link href="/legal/refund">{t("footer.refund")}</Link>
        </p>
      ) : null}
      <p className="muted small">{t("price.rule").replace("{n}", String(NOTICE_DAYS))}</p>
    </div>
  );
}
