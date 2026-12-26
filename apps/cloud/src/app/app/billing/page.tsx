"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { PaymentLogos } from "@/components/PaymentLogos";
import { TelegramButton } from "@/components/TelegramButton";
import { LEGAL } from "@/lib/legal-config";

interface BillingState {
  subscription: { planId: string; status: string; currentPeriodEnd: string; trialEndsAt: string } | null;
  invoices: Array<{ billNo: string; amountAmd: number; status: string; planId: string }>;
  terminals?: Array<{ id: string; publicId: string; deviceId: string | null }>;
  store?: { publicId: string } | null;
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

  async function unlink(terminalId: string) {
    await fetch("/api/billing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "unlinkTerminal", terminalId }),
    });
    await load();
  }

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p>{t("common.loading")}</p>;

  const status = data.subscription?.status ?? "expired";
  const statusLabel =
    status === "trial" ? t("billing.trial") : status === "active" ? t("billing.active") : status === "grace" ? t("billing.grace") : t("billing.expired");
  const company = locale === "hy" ? LEGAL.companyNameHy : LEGAL.companyNameRu;
  const address = locale === "hy" ? LEGAL.addressHy : LEGAL.addressRu;
  const bank = locale === "hy" ? LEGAL.bankNameHy : LEGAL.bankNameRu;
  const plan = (data.subscription?.planId ?? "start") as keyof typeof LEGAL.plans;
  const seatLimit = LEGAL.plans[plan]?.tills ?? 1;
  const activeSeats = (data.terminals ?? []).filter((row) => row.deviceId).length;

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.billing")}</h1>
      <div className={`banner ${status === "expired" || status === "grace" ? "warn" : ""}`}>
        {statusLabel} · {data.subscription?.planId === "pro" ? t("billing.planPro") : data.subscription?.planId === "network" ? t("billing.planNetwork") : t("billing.planStart")} · {t("billing.until")}{" "}
        {(data.subscription?.currentPeriodEnd ?? data.subscription?.trialEndsAt ?? "").slice(0, 10)}
      </div>
      {data.store?.publicId ? (
        <p>
          {t("ids.store")}: <span className="id-chip">{data.store.publicId}</span>
        </p>
      ) : null}
      <p>
        {t("billing.seats")}: {activeSeats} / {seatLimit}
      </p>
      <PaymentLogos />
      <div className="card billing-help" style={{ marginTop: 16 }}>
        <h3>{t("billing.helpTitle")}</h3>
        <p>{t("billing.helpBody")}</p>
        <p>
          {LEGAL.supportEmail} · {LEGAL.telegram}
        </p>
        <TelegramButton label={t("contacts.writeTelegram")} />
      </div>
      <div className="grid-3" style={{ marginTop: 16 }}>
        {(["start", "pro", "network"] as const).map((planId) => (
          <article className="price" key={planId}>
            <div>{planId === "start" ? t("pricing.start") : planId === "pro" ? t("pricing.pro") : t("pricing.network")}</div>
            <strong>
              {LEGAL.plans[planId].priceAmd.toLocaleString("hy-AM")} {t("common.amd")}
            </strong>
            <p>
              {LEGAL.plans[planId].tills} · {t("license.seats")}
            </p>
            <button className="btn btn-primary" type="button" onClick={() => void pay(planId, "idram")}>
              {t("billing.payIdram")}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => void pay(planId, "bank")}>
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
            {company} · {t("contacts.tin")} {LEGAL.tin}
          </p>
          <p>{address}</p>
          <p>
            {LEGAL.phone} · {LEGAL.email}
          </p>
          <p>
            {invoice.billNo} · {invoice.amountAmd} {t("common.amd")}
          </p>
          <p>
            {LEGAL.bankAccount} · {bank}
          </p>
        </div>
      ) : null}
      <div className="card" style={{ marginTop: 16 }}>
        <h3>{t("settings.terminals")}</h3>
        <table className="table">
          <thead>
            <tr>
              <th>{t("ids.terminal")}</th>
              <th>{t("ids.device")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(data.terminals ?? []).map((terminal) => (
              <tr key={terminal.id}>
                <td>
                  <span className="id-chip">{terminal.publicId}</span>
                </td>
                <td>{terminal.deviceId ?? t("license.unbound")}</td>
                <td>
                  {terminal.deviceId ? (
                    <button className="btn btn-ghost" type="button" onClick={() => void unlink(terminal.id)}>
                      {t("license.unlink")}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
