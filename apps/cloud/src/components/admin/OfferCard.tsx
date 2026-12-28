"use client";

import { useState, type FormEvent } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { quote, type YearOffer } from "@/lib/offer";
import type { AdminPlan, useAdminApi } from "./useAdminData";

type Input = { target: HTMLInputElement };

/** Оплата за год и акция. Рядом сразу видно, сколько будет стоить год на каждом тарифе. */
export function OfferCard({ offer, plans, api, onSaved }: { offer: YearOffer; plans: AdminPlan[]; api: ReturnType<typeof useAdminApi>; onSaved: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const [form, setForm] = useState<YearOffer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = form ?? offer;
  const promo = (patch: Partial<YearOffer["promo"]>) => setForm({ ...value, promo: { ...value.promo, ...patch } });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/plans", { offer: form });
      await onSaved();
      setForm(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={(e: FormEvent) => void save(e)}>
      <h2>{t("admin.offer.title")}</h2>
      <p className="muted card-hint">{t("admin.offer.hint")}</p>
      <label className="check">
        <input type="checkbox" checked={value.promo.enabled} onChange={(e: Input) => promo({ enabled: e.target.checked })} />
        {t("admin.offer.on")}
      </label>
      <div className="grid-3 offer-fields">
        <label className="field">
          {t("admin.offer.percent")}
          <input type="number" min={1} max={90} required value={value.promo.percent || ""} onChange={(e: Input) => promo({ percent: Math.round(Number(e.target.value) || 0) })} />
        </label>
        <label className="field">
          {t("admin.offer.until")}
          <input type="date" required value={value.promo.until} onChange={(e: Input) => promo({ until: e.target.value })} />
        </label>
        <label className="field">
          {t("admin.offer.months")}
          <input type="number" min={1} max={12} required value={value.yearMonths || ""} onChange={(e: Input) => setForm({ ...value, yearMonths: Math.round(Number(e.target.value) || 0) })} />
        </label>
      </div>
      <ul className="list">
        {plans
          .filter((p) => p.isActive && p.priceAmd > 0)
          .map((plan) => {
            const year = quote(plan, 12, 0, value);
            return (
              <li key={plan.code}>
                <span>{locale === "hy" ? plan.nameHy : plan.nameRu}</span>
                <span className="nowrap">
                  {year.savedAmd > 0 ? <s className="muted">{formatAmdAmount(year.fullAmd)}</s> : null}{" "}
                  <b>
                    {formatAmdAmount(year.amountAmd)} {t("common.amd")}
                  </b>{" "}
                  / {t("billing.year")}
                </span>
              </li>
            );
          })}
      </ul>
      {error ? <p className="error">{error}</p> : null}
      {form ? (
        <div className="form-foot">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {t("common.save")}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>
            {t("common.cancel")}
          </button>
        </div>
      ) : null}
    </form>
  );
}
