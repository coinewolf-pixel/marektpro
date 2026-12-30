"use client";

import { useEffect, useState, type ReactNode } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { formatDay } from "@/lib/format";
import { perDayAmd, promoActive, promoEnd, quote, type YearOffer } from "@/lib/offer";
import { useLocale } from "./LocaleProvider";
import type { PublicPlan } from "./PlanCards";

/** Обратный отсчёт. Время берём только в браузере: на сервере оно успело бы устареть. */
function Countdown({ until }: { until: number }) {
  const { t } = useLocale();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = now === null ? null : Math.max(0, Math.floor((until - now) / 1000));
  const cells = [
    [left === null ? null : Math.floor(left / 86_400), t("promo.days")],
    [left === null ? null : Math.floor(left / 3600) % 24, t("promo.hours")],
    [left === null ? null : Math.floor(left / 60) % 60, t("promo.minutes")],
    [left === null ? null : left % 60, t("promo.seconds")],
  ] as const;
  return (
    <div className="countdown" role="timer" aria-label={t("promo.left")}>
      {cells.map(([value, label]) => (
        <div key={label}>
          <b>{value === null ? "–" : String(value).padStart(2, "0")}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Акция «год со скидкой»: самая доступная цена, срок и отсчёт. Закончившаяся акция исчезает сама.
 * На праздники (`festive`) это подарок: красная бумага, золотой бант и ценник, как на полке магазина.
 */
export function PromoBand({ plans, offer, note, action, festive = false }: { plans: PublicPlan[]; offer: YearOffer; note?: string; action?: ReactNode; festive?: boolean }) {
  const { t, locale } = useLocale();
  const cheapest = [...plans].filter((p) => p.priceAmd > 0).sort((a, b) => a.priceAmd - b.priceAmd)[0];
  if (!cheapest || !promoActive(offer)) return null;
  const price = quote(cheapest, 12, 0, offer);
  const fill = (text: string) =>
    text
      .replace("{p}", String(offer.promo.percent))
      .replace("{date}", formatDay(promoEnd(offer), locale))
      .replace("{price}", formatAmdAmount(price.amountAmd))
      .replace("{full}", formatAmdAmount(price.fullAmd))
      .replace("{day}", formatAmdAmount(perDayAmd(price.amountAmd, 12)));
  const amd = t("common.amd");
  if (festive)
    return (
      <section className="gift" aria-labelledby="gift-title">
        <div className="gift-front">
          <div className="gift-tag">
            <p className="gift-plan">{locale === "hy" ? cheapest.nameHy : cheapest.nameRu}</p>
            <p className="gift-price">
              {formatAmdAmount(price.amountAmd)} <span>{amd}</span>
            </p>
            <p className="gift-term">
              {t("gift.year")}{" "}
              <s>
                {formatAmdAmount(price.fullAmd)} {amd}
              </s>
            </p>
            <p className="gift-day">{fill(t("gift.day"))}</p>
            <b className="gift-percent">−{offer.promo.percent}%</b>
          </div>
          <img className="gift-bow" src="/holiday/bow.webp" width={620} height={517} alt="" />
        </div>
        <div className="gift-text">
          <h2 id="gift-title">{t("gift.title")}</h2>
          <p className="gift-lead">{fill(t("gift.lead"))}</p>
          <p>{t("gift.month").replace("{price}", formatAmdAmount(cheapest.priceAmd).replace(/\s/g, "\u00a0"))}</p>
          {note ? <p>{note}</p> : null}
          <div className="gift-end">
            <div>
              <p className="gift-left">{t("promo.left")}</p>
              <Countdown until={promoEnd(offer)} />
            </div>
            {action}
          </div>
        </div>
      </section>
    );
  return (
    <section className="promo" aria-label={fill(t("promo.title"))}>
      <div className="promo-percent" aria-hidden="true">
        −{offer.promo.percent}%
      </div>
      <div className="promo-text">
        <h2>{fill(t("promo.title"))}</h2>
        <p className="promo-until">{fill(t("promo.until"))}</p>
        <p>{fill(t("promo.from"))}</p>
        {note ? <p className="promo-note">{note}</p> : null}
      </div>
      <div className="promo-side">
        <Countdown until={promoEnd(offer)} />
        {action}
      </div>
    </section>
  );
}
