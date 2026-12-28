"use client";

import { useEffect, useState, type ReactNode } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { useLocale } from "./LocaleProvider";

export interface PublicPlan {
  code: string;
  nameHy: string;
  nameRu: string;
  priceAmd: number;
  maxBranches: number;
  maxTerminals: number;
}

/** Тарифы как они есть в базе: цена и лимиты на сайте совпадают со счётом. */
export function PlanCards({ plans: given, current, action }: {
  plans?: PublicPlan[];
  current?: string;
  action: (plan: PublicPlan) => ReactNode;
}) {
  const { t, locale } = useLocale();
  const [loaded, setLoaded] = useState<PublicPlan[]>([]);
  const plans = given ?? loaded;

  useEffect(() => {
    if (given) return;
    void fetch("/api/plans")
      .then((r) => r.json())
      .then((data: { plans?: PublicPlan[] }) => setLoaded(data.plans ?? []))
      .catch(() => undefined);
  }, [given]);

  return (
    <div className="grid-3">
      {plans.map((plan) => (
        <article className={plan.code === current ? "price current" : "price"} key={plan.code}>
          <div>{locale === "hy" ? plan.nameHy : plan.nameRu}</div>
          <strong>
            {formatAmdAmount(plan.priceAmd)} {t("common.amd")}
            <small> / {t("billing.month")}</small>
          </strong>
          <p>
            {t("billing.upToTills")}: {plan.maxTerminals} · {t("billing.upToBranches")}: {plan.maxBranches}
          </p>
          {action(plan)}
        </article>
      ))}
    </div>
  );
}
