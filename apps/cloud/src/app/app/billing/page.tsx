"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { LEGAL } from "@/lib/legal-config";

interface BillingState {
  subscription: { planId: string; status: string; currentPeriodEnd: string; trialEndsAt: string } | null;
  invoices: Array<{ billNo: string; amountAmd: number; status: string; planId: string }>;
}

export default function BillingPage() {
  const { t, locale } = useLocale();
  const [data, setData] = useState<BillingState | null>(null);
  const [error, setError] = useState("");
  const [checkout, setCheckout] = useState<{ action: string; fields: Record<string, string> } | null>(null);
  const [invoice, setInvoice] = useState<{ billNo: string; amountAmd: number } | null>(null);

  async function load() {
    const res = await fetch("/api/billing");
    if (!res.ok) {
      setError(t("error.forbidden"));
      return;
    }
    setData(await res.json());
  }

  useEffect(() => {
    void load();
  }, []);

  async function pay(planId: string, method: string) {
    const res = await fetch("/api/billing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ planId, method, locale }),
    });
    const body = (await res.json()) as {
      invoice: { billNo: string; amountAmd: number };
      checkout: { action: string; fields: Record<string, string> };
    };
    setInvoice(method === "bank" ? body.invoice : null);
    setCheckout(method === "idram" ? body.checkout : null);
    await load();
  }

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p>{t("common.loading")}</p>;

  const status = data.subscription?.status ?? "expired";
  const statusLabel =
    status === "trial" ? t("billing.trial") : status === "active" ? t("billing.active") : status === "grace" ? t("billing.grace") : t("billing.expired");

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.billing")}</h1>
      <div className={`banner ${status === "expired" || status === "grace" ? "warn" : ""}`}>
        {statusLabel} · {data.subscription?.planId} · {t("billing.until")}{" "}
        {(data.subscription?.currentPeriodEnd ?? data.subscription?.trialEndsAt ?? "").slice(0, 10)}
      </div>
      <div className="grid-3">
        {(["start", "pro", "network"] as const).map((plan) => (
          <article className="price" key={plan}>
            <div>{plan === "start" ? t("pricing.start") : plan === "pro" ? t("pricing.pro") : t("pricing.network")}</div>
            <strong>
              {LEGAL.plans[plan].priceAmd.toLocaleString("hy-AM")} {t("common.amd")}
            </strong>
            <button className="btn btn-primary" type="button" onClick={() => void pay(plan, "idram")}>
              {t("billing.payIdram")}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => void pay(plan, "bank")}>
              {t("billing.invoice")}
            </button>
          </article>
        ))}
      </div>
      {checkout ? (
        <form className="card" method="POST" action={checkout.action} style={{ marginTop: 16 }}>
          {Object.entries(checkout.fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <button className="btn btn-navy" type="submit">
            {t("billing.payIdram")}
          </button>
        </form>
      ) : null}
      {invoice ? (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>{t("billing.invoice")}</h3>
          <p>
            {LEGAL.companyNameHy} · {LEGAL.tin}
          </p>
          <p>
            {invoice.billNo} · {invoice.amountAmd} {t("common.amd")}
          </p>
          <p>
            {LEGAL.bankAccount} · {LEGAL.bankNameHy}
          </p>
        </div>
      ) : null}
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>№</th>
            <th>{t("billing.switch")}</th>
            <th>{t("hero.total")}</th>
            <th>{t("billing.active")}</th>
          </tr>
        </thead>
        <tbody>
          {data.invoices.map((inv) => (
            <tr key={inv.billNo}>
              <td>{inv.billNo}</td>
              <td>{inv.planId === "start" ? t("pricing.start") : inv.planId === "pro" ? t("pricing.pro") : t("pricing.network")}</td>
              <td>{inv.amountAmd.toLocaleString("hy-AM")}</td>
              <td>{inv.status === "paid" ? t("billing.paidStatus") : t("billing.pending")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
