"use client";

import { useState, type FormEvent } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { OfferCard } from "@/components/admin/OfferCard";
import { useAdminData, type AdminPlan } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import { formatDay } from "@/lib/format";
import { NOTICE_DAYS, raiseDate } from "@/lib/price-change";

const NEW_PLAN = { id: "", code: "", nameHy: "", nameRu: "", priceAmd: 0, maxBranches: 1, maxTerminals: 1, extraTillAmd: 0, nextPriceAmd: null, nextExtraTillAmd: null, nextPriceAt: null, isActive: true, sortOrder: 0 } satisfies AdminPlan;

export default function AdminPlansPage() {
  const { t, locale } = useLocale();
  const { stores, plans, offer, error, reload, api } = useAdminData();
  const [form, setForm] = useState<AdminPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    setSaveError("");
    try {
      const { id, sortOrder, nextPriceAmd: _price, nextExtraTillAmd: _till, nextPriceAt: _at, ...rest } = form;
      await api("/api/admin/plans", { ...rest, ...(id ? { id, sortOrder } : {}) });
      await reload();
      setForm(null);
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const saved = form ? plans.find((p) => p.id === form.id) : undefined;
  // подорожание владелец видит до сохранения: действовать оно начнёт не сразу
  const raising = Boolean(form && saved && (form.priceAmd > saved.priceAmd || (saved.extraTillAmd > 0 && form.extraTillAmd > saved.extraTillAmd)));

  const number = (key: "priceAmd" | "maxTerminals" | "maxBranches" | "extraTillAmd", label: string, min: number) => (
    <label className="field">
      {label}
      <input
        type="number"
        required
        min={min}
        value={form![key] || (min === 0 && (form!.id || key === "extraTillAmd") ? 0 : "")}
        onChange={(e: any) => setForm({ ...form!, [key]: Math.round(Number(e.target.value) || 0) })}
      />
    </label>
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("admin.plans")}</h1>
        <button type="button" className="btn btn-primary" onClick={() => setForm(NEW_PLAN)}>
          <Icon name="plus" size={18} /> {t("admin.newPlan")}
        </button>
      </div>
      <p className="muted">{t("admin.plansHint")}</p>
      <div className="grid-3">
        {plans.map((plan) => (
          <article className={plan.isActive ? "price" : "price off"} key={plan.code}>
            <div>
              {locale === "hy" ? plan.nameHy : plan.nameRu} {plan.isActive ? null : <span className="tag">{t("admin.disabled")}</span>}
            </div>
            <strong>
              {formatAmdAmount(plan.priceAmd)} {t("common.amd")}
              <small> / {t("billing.month")}</small>
            </strong>
            <p>
              {t("admin.tills")}: {plan.maxTerminals} · {t("admin.branches")}: {plan.maxBranches}
              <br />
              {plan.extraTillAmd > 0 ? (
                <>
                  {t("billing.extraTill")}: +{formatAmdAmount(plan.extraTillAmd)} {t("common.amd")}
                  <br />
                </>
              ) : null}
              {t("admin.planStores")}: {stores.filter((s) => s.subscription.planId === plan.code).length}
            </p>
            {plan.nextPriceAt ? (
              <div className="banner warn price-pending">
                <span>
                  {t("price.from").replace("{date}", formatDay(plan.nextPriceAt, locale))}{" "}
                  {plan.nextPriceAmd ? `${formatAmdAmount(plan.nextPriceAmd)} ${t("common.amd")} / ${t("billing.month")}` : null}
                  {plan.nextPriceAmd && plan.nextExtraTillAmd ? ", " : null}
                  {plan.nextExtraTillAmd ? `${t("billing.extraTill").toLowerCase()} +${formatAmdAmount(plan.nextExtraTillAmd)} ${t("common.amd")}` : null}
                </span>
                <ConfirmButton className="btn btn-ghost btn-sm" label={t("admin.raiseCancel")} sure={t("admin.raiseSure")} onConfirm={() => void api("/api/admin/plans", { code: plan.code, cancelRaise: true }).then(reload)}>
                  {t("admin.raiseCancel")}
                </ConfirmButton>
              </div>
            ) : null}
            <button type="button" className="btn btn-ghost" onClick={() => setForm(plan)}>
              {t("products.edit")}
            </button>
          </article>
        ))}
      </div>
      <OfferCard offer={offer} plans={plans} api={api} onSaved={reload} />
      {form ? (
        <div className="drawer-back" onClick={() => setForm(null)}>
          <form className="drawer" onClick={(e: any) => e.stopPropagation()} onSubmit={(e: FormEvent) => void save(e)}>
            <header>
              <h2>{form.id ? t("products.edit") : t("admin.newPlan")}</h2>
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={() => setForm(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="drawer-body">
              <div className="grid-2">
                <label className="field">
                  {t("products.nameHy")}
                  <input required value={form.nameHy} onChange={(e: any) => setForm({ ...form, nameHy: e.target.value })} />
                </label>
                <label className="field">
                  {t("products.nameRu")}
                  <input required value={form.nameRu} onChange={(e: any) => setForm({ ...form, nameRu: e.target.value })} />
                </label>
                {number("priceAmd", `${t("admin.price")}, ${t("common.amd")} / ${t("billing.month")}`, 0)}
                {form.id ? null : (
                  <label className="field">
                    {t("admin.planCode")}
                    <input required pattern="[a-z0-9_]{2,32}" placeholder="mini" value={form.code} onChange={(e: any) => setForm({ ...form, code: e.target.value.toLowerCase() })} />
                  </label>
                )}
                {number("maxTerminals", t("admin.maxTerminals"), 1)}
                {number("maxBranches", t("admin.maxBranches"), 1)}
                {number("extraTillAmd", `${t("admin.extraTill")} (${t("admin.extraTillHint")})`, 0)}
                <label className="check">
                  <input type="checkbox" checked={form.isActive} onChange={(e: any) => setForm({ ...form, isActive: e.target.checked })} />
                  {t("admin.planOnSite")}
                </label>
              </div>
              {raising ? <p className="banner warn">{t("admin.raise").replace("{date}", formatDay(raiseDate(), locale)).replace("{n}", String(NOTICE_DAYS))}</p> : null}
            </div>
            <footer>
              {saveError ? <p className="error">{saveError}</p> : null}
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>
                {t("common.cancel")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t("common.save")}
              </button>
            </footer>
          </form>
        </div>
      ) : null}
    </div>
  );
}
