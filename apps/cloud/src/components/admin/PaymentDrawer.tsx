"use client";

import { useState, type FormEvent } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminStore } from "@/lib/admin";
import { formatDate } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";
import type { AdminPlan, useAdminApi } from "./useAdminData";

const METHODS = ["cash", "bank", "card", "idram", "free"] as const;
const MONTHS = [1, 3, 6, 12];
const PERIOD_MS = 30 * 86_400_000;

/** Деньги пришли мимо сайта (наличные, перевод) или продлеваем бесплатно: запись остаётся в платежах. */
export function PaymentDrawer({ store, plans, api, onClose, onSaved }: {
  store: AdminStore;
  plans: AdminPlan[];
  api: ReturnType<typeof useAdminApi>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const [planId, setPlanId] = useState(store.subscription.planId);
  const [months, setMonths] = useState(1);
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [custom, setCustom] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const plan = plans.find((p) => p.code === planId);
  const amount = method === "free" ? 0 : (custom ?? (plan?.priceAmd ?? 0) * months);
  const until = new Date(Math.max(Date.now(), Date.parse(store.subscription.endsAt)) + months * PERIOD_MS).toISOString();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/payments", { action: "record", storeId: store.id, planId, months, amountAmd: amount, method });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="drawer-back" onClick={onClose}>
      <form className="drawer" onClick={(e: any) => e.stopPropagation()} onSubmit={(e: FormEvent) => void save(e)}>
        <header>
          <h2>{t("admin.takePayment")}</h2>
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="drawer-body">
          <p className="drawer-lead">
            <b>{store.name}</b> <span className="id-chip">{store.publicId}</span>
          </p>
          <label className="field">
            {t("billing.plan")}
            <select
              value={planId}
              onChange={(e: any) => {
                setPlanId(e.target.value);
                setCustom(null);
              }}
            >
              {plans.map((p) => (
                <option key={p.code} value={p.code}>
                  {locale === "hy" ? p.nameHy : p.nameRu} · {formatAmdAmount(p.priceAmd)} {t("common.amd")}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            {t("admin.months")}
            <div className="methods four">
              {MONTHS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={months === n ? "active" : ""}
                  aria-pressed={months === n}
                  onClick={() => {
                    setMonths(n);
                    setCustom(null);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            {t("admin.method")}
            <select value={method} onChange={(e: any) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`admin.method.${m}` as CloudI18nKey)}
                </option>
              ))}
            </select>
          </label>
          {method === "free" ? null : (
            <label className="field">
              {t("admin.amount")}
              <input type="number" inputMode="numeric" min={1} required value={amount || ""} onChange={(e: any) => setCustom(Math.max(0, Math.round(Number(e.target.value) || 0)))} />
            </label>
          )}
          <div className="banner">
            {t("admin.paidUntil")} <b>{formatDate(until)}</b>
          </div>
        </div>
        <footer>
          {error ? <p className="error">{error}</p> : null}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {method === "free" ? t("admin.extendFree") : `${t("admin.takePayment")} ${formatAmdAmount(amount)} ${t("common.amd")}`}
          </button>
        </footer>
      </form>
    </div>
  );
}
