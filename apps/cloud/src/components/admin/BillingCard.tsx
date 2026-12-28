"use client";

import { useState, type FormEvent } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useLocale } from "@/components/LocaleProvider";
import { companyBank, companyName } from "@/lib/contacts";
import { useAdminApi, type PlatformSettings } from "./useAdminData";

/** Счета и оплата: автосчета после проверки реквизитов и свои ключи Idram. Секретный ключ после сохранения не показывается. */
export function BillingCard({ data, onChange }: { data: PlatformSettings; onChange: (next: PlatformSettings) => void }) {
  const { t, locale } = useLocale();
  const api = useAdminApi();
  const { billing, idram, contacts } = data;
  const [account, setAccount] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  async function act(body: object) {
    setBusy(true);
    setError("");
    try {
      onChange(await api<PlatformSettings>("/api/admin/settings", body));
      setAccount("");
      setSecret("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const auto = (patch: { enabled?: boolean; suspend?: boolean }) => void act({ action: "billing", billing: patch });

  return (
    <section className="card">
      <h2>
        {t("auto.title")} <span className={billing.enabled ? "tag ok" : "tag warn"}>{t(billing.enabled ? "auto.on" : "auto.off")}</span>
      </h2>
      <p className="muted card-hint">{t("auto.hint")}</p>
      {billing.enabled ? (
        <>
          <label className="check">
            <input type="checkbox" disabled={busy} checked={billing.suspend} onChange={(e: { target: HTMLInputElement }) => auto({ suspend: e.target.checked })} />
            {t("auto.suspend")}
          </label>
          <p className="muted small">{t("auto.suspendHint")}</p>
          <div className="form-foot">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => auto({ enabled: false })}>
              {t("auto.disable")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p>{t("auto.check")}</p>
          <dl className="facts">
            <dt>{t("billing.receiver")}</dt>
            <dd>
              {companyName(contacts, locale)}, {t("contacts.tin")} {contacts.tin}
            </dd>
            <dt>{t("billing.account")}</dt>
            <dd>
              <b>{contacts.bankAccount}</b>, {companyBank(contacts, locale)}
            </dd>
          </dl>
          <div className="form-foot">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => auto({ enabled: true })}>
              {t("auto.enable")}
            </button>
          </div>
        </>
      )}
      {billing.mail ? null : <p className="banner warn">{t("auto.noMail")}</p>}

      <h3>
        Idram <span className={idram.enabled ? "tag ok" : "tag"}>{t(idram.enabled ? "auto.on" : "auto.off")}</span>
      </h3>
      <p className="muted card-hint">{t("idram.hint")}</p>
      {idram.enabled ? (
        <div className="form-foot">
          <span>
            {t("idram.account")}: <b>{idram.recAccount}</b>
            {idram.source === "server" ? <span className="muted small"> · {t("idram.fromServer")}</span> : null}
          </span>
          {idram.source === "admin" ? (
            <ConfirmButton className="btn btn-ghost btn-sm" label={t("idram.remove")} sure={t("idram.removeSure")} disabled={busy} onConfirm={() => void act({ action: "idram.remove" })}>
              {t("idram.remove")}
            </ConfirmButton>
          ) : null}
        </div>
      ) : (
        <>
          <ol className="steps">
            <li>{t("idram.step1")}</li>
            <li>
              {t("idram.step2")}
              <div className="copy-rows">
                {([["RESULT_URL", idram.urls.result], ["SUCCESS_URL", idram.urls.success], ["FAIL_URL", idram.urls.fail]] as const).map(([name, url]) => (
                  <div key={name} className="copy-row">
                    <span className="muted small">{name}</span>
                    <code>{url}</code>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(url).then(() => setCopied(name));
                      }}
                    >
                      {t(copied === name ? "idram.copied" : "idram.copy")}
                    </button>
                  </div>
                ))}
              </div>
            </li>
            <li>{t("idram.step3")}</li>
          </ol>
          <form
            className="secret-row two"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void act({ action: "idram.save", recAccount: account, secretKey: secret });
            }}
          >
            <label className="field">
              {t("idram.account")}
              <input inputMode="numeric" autoComplete="off" value={account} onChange={(e: { target: HTMLInputElement }) => setAccount(e.target.value)} />
            </label>
            <label className="field">
              {t("idram.secret")}
              <input type="password" autoComplete="new-password" value={secret} onChange={(e: { target: HTMLInputElement }) => setSecret(e.target.value)} />
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy || !account.trim() || !secret.trim()}>
              {t("idram.enable")}
            </button>
          </form>
        </>
      )}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
