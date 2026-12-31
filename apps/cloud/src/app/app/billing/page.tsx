"use client";

import { useEffect, useState } from "react";
import { formatAmdAmount, tillName } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { ConfirmButton } from "@/components/ConfirmButton";
import { PaymentLogos } from "@/components/PaymentLogos";
import { PlanCards, type PlanChoice, type PublicPlan } from "@/components/PlanCards";
import { PromoBand } from "@/components/PromoBand";
import { SupportButton } from "@/components/SupportButton";
import { termLabel } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import type { YearOffer } from "@/lib/offer";
import { useUi } from "@/components/UiProvider";
import { companyBank, companyName } from "@/lib/contacts";
import type { CloudI18nKey } from "@/lib/i18n";

interface BillingState {
  subscription: { planId: string; status: string; currentPeriodEnd: string; extraTills: number } | null;
  /** Тариф и условия, по которым магазин работает сейчас, даже если на сайте этот тариф уже другой. */
  terms: { planId: string; nameHy: string; nameRu: string; maxTerminals: number };
  invoices: Array<{ billNo: string; amountAmd: number; months: number; extraTills: number; validUntil: string | null; status: string; planId: string; createdAt: string; paidAt: string | null }>;
  plans: PublicPlan[];
  offer: YearOffer;
  terminals?: Array<{ id: string; publicId: string; name: string; deviceId: string | null }>;
  store?: { publicId: string } | null;
  idram: { enabled: boolean };
}

export default function BillingPage() {
  const { t, locale } = useLocale();
  const { contacts } = useUi();
  const [data, setData] = useState<BillingState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState("");
  const [copied, setCopied] = useState("");
  /** Человек вернулся со страницы Idram: ждём подтверждение, оно приходит серверу отдельно. */
  const [back, setBack] = useState<"" | "waiting" | "paid" | "failed">("");

  async function load() {
    const res = await fetch("/api/billing");
    if (!res.ok) return setError(t("error.forbidden"));
    const next = (await res.json()) as BillingState;
    setData(next);
    return next;
  }

  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    if (params.get("failed")) setBack("failed");
    if (!params.get("paid")) return;
    setBack("waiting");
    let tries = 0;
    const timer = window.setInterval(async () => {
      tries += 1;
      const next = await load();
      const last = next?.invoices.filter((i) => i.status === "paid").sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""))[0];
      if (last?.paidAt && Date.now() - Date.parse(last.paidAt) < 15 * 60_000) setBack("paid");
      else if (tries < 20) return;
      window.clearInterval(timer);
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);

  async function pay(planId: string, { months, extraTills }: PlanChoice, method: "idram" | "bank") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planId, months, extraTills, method, locale }),
      });
      if (!res.ok) {
        const problem = (await res.json().catch(() => ({}))) as { messageHy?: string; messageRu?: string };
        setError((locale === "hy" ? problem.messageHy : problem.messageRu) || t("common.error"));
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const body = (await res.json()) as {
        invoice: { billNo: string; amountAmd: number };
        checkout: { action: string; fields: Record<string, string> };
      };
      if (method === "bank") {
        setChosen(body.invoice.billNo);
        await load();
        document.getElementById("invoice")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      // Idram принимает оплату на своей странице
      const form = document.createElement("form");
      form.method = "POST";
      form.action = body.checkout.action;
      for (const [name, value] of Object.entries(body.checkout.fields)) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        form.append(input);
      }
      document.body.append(form);
      form.submit();
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
    }
  }

  async function unlink(terminalId: string) {
    await fetch("/api/billing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "unlinkTerminal", terminalId }),
    });
    await load();
  }

  if (!data) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const status = data.subscription?.status ?? "expired";
  const planName = (code: string) => {
    const found = data.plans.find((p) => p.code === code) ?? (data.terms.planId === code ? data.terms : null);
    return found ? (locale === "hy" ? found.nameHy : found.nameRu) : code;
  };
  const pending = data.invoices.filter((i) => i.status === "pending");
  // открытый счёт виден сразу: выбранный только что или последний выписанный
  const invoice = pending.find((i) => i.billNo === chosen) ?? pending[pending.length - 1];
  const seats = data.terms.maxTerminals;
  const bound = (data.terminals ?? []).filter((row) => row.deviceId);

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.billing")}</h1>
        {data.store?.publicId ? <span className="id-chip">{data.store.publicId}</span> : null}
      </div>
      <div className={status === "expired" || status === "grace" ? "banner warn" : "banner"}>
        <b>{planName(data.subscription?.planId ?? "start")}</b> · {t(`billing.${status}` as CloudI18nKey)} · {t("billing.until")}{" "}
        {formatDate(data.subscription?.currentPeriodEnd ?? "")} · {t("billing.seats")}: {bound.length} / {seats}
      </div>
      {error ? <p className="error">{error}</p> : null}

      {back ? <p className={back === "failed" ? "banner warn" : "banner"}>{t(`billing.back.${back}` as CloudI18nKey)}</p> : null}

      {invoice ? (
        <div className="card" id="invoice">
          <h3>
            {t("mail.bill")} {invoice.billNo}
          </h3>
          <dl className="facts">
            <dt>{t("billing.plan")}</dt>
            <dd>{planName(invoice.planId)}</dd>
            <dt>{t("billing.term")}</dt>
            <dd>
              {termLabel(invoice.months, t)}
              {invoice.extraTills > 0 ? `, ${t("billing.extraTills")}: ${invoice.extraTills}` : null}
            </dd>
            <dt>{t("hero.total")}</dt>
            <dd>
              <b>
                {formatAmdAmount(invoice.amountAmd)} {t("common.amd")}
              </b>
            </dd>
            <dt>{t("billing.receiver")}</dt>
            <dd>
              {companyName(contacts, locale)}, {t("contacts.tin")} {contacts.tin}
            </dd>
            <dt>{t("billing.account")}</dt>
            <dd>
              {contacts.bankAccount}, {companyBank(contacts, locale)}
            </dd>
          </dl>
          <div className="pay-purpose">
            <span>{t("invoice.purpose")}</span>
            <b>{invoice.billNo}</b>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(invoice.billNo).then(() => setCopied(invoice.billNo))}>
              {t(copied === invoice.billNo ? "idram.copied" : "idram.copy")}
            </button>
            <p>
              {t("invoice.purposeHint")}
              {invoice.validUntil ? ` ${t("billing.payUntil")} ${formatDate(invoice.validUntil)}.` : null}
            </p>
          </div>
          <div className="form-foot">
            {data.idram.enabled ? (
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void pay(invoice.planId, invoice, "idram")}>
                {t("billing.payIdram")}
              </button>
            ) : null}
            <a className="btn btn-ghost" href={`/api/billing/invoice?no=${invoice.billNo}&lang=${locale}&format=pdf`} download>
              {t("invoice.pdf")}
            </a>
            <a className="btn btn-ghost" href={`/api/billing/invoice?no=${invoice.billNo}&lang=${locale}`} target="_blank" rel="noopener noreferrer">
              {t("invoice.open")}
            </a>
          </div>
        </div>
      ) : null}

      {invoice?.months === 12 ? null : <PromoBand plans={data.plans} offer={data.offer} note={t("billing.keepDays")} />}

      <PlanCards
        plans={data.plans}
        offer={data.offer}
        current={data.subscription?.planId}
        currentExtra={data.subscription?.extraTills}
        action={(p, choice) => (
          <>
            {data.idram.enabled ? (
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void pay(p.code, choice, "idram")}>
                {t("billing.payIdram")}
              </button>
            ) : null}
            <button
              className={data.idram.enabled ? "btn btn-ghost" : "btn btn-primary"}
              type="button"
              disabled={busy}
              onClick={() => void pay(p.code, choice, "bank")}
            >
              {t("billing.invoice")}
            </button>
          </>
        )}
      />
      {data.idram.enabled ? <PaymentLogos /> : null}

      {data.invoices.length > 0 ? (
        <div className="card">
          <h3>{t("billing.history")}</h3>
          <table className="table stack">
            <thead>
              <tr>
                <th>№</th>
                <th>{t("billing.date")}</th>
                <th>{t("billing.plan")}</th>
                <th className="num">{t("hero.total")}</th>
                <th>{t("billing.state")}</th>
              </tr>
            </thead>
            <tbody>
              {[...data.invoices].reverse().map((inv) => (
                <tr key={inv.billNo}>
                  <td>{inv.billNo}</td>
                  <td data-label={t("billing.date")}>{formatDate(inv.createdAt)}</td>
                  <td data-label={t("billing.plan")}>
                    {planName(inv.planId)}, {termLabel(inv.months, t)}
                  </td>
                  <td data-label={t("hero.total")} className="num">
                    {formatAmdAmount(inv.amountAmd)} {t("common.amd")}
                  </td>
                  <td data-label={t("billing.state")}>
                    <span className={inv.status === "paid" ? "tag ok" : inv.status === "pending" ? "tag warn" : "tag"}>
                      {t(`billing.invoice.${inv.status}` as CloudI18nKey)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {bound.length > 0 ? (
        <div className="card">
          <h3>{t("settings.terminals")}</h3>
          <table className="table">
            <tbody>
              {bound.map((terminal) => (
                <tr key={terminal.id}>
                  <td>
                    <b>{tillName(terminal.name, locale)}</b> <span className="id-chip">{terminal.publicId}</span>
                  </td>
                  <td className="actions">
                    <ConfirmButton
                      className="btn btn-ghost btn-sm"
                      label={t("license.unlink")}
                      sure={t("license.unlinkSure")}
                      onConfirm={() => void unlink(terminal.id)}
                    >
                      {t("license.unlink")}
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="card billing-help">
        <h3>{t("billing.helpTitle")}</h3>
        <p>{t("billing.helpBody")}</p>
        <SupportButton label={t("contacts.writeTelegram")} />
      </div>
    </div>
  );
}
