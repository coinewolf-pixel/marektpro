"use client";

import { useState, type FormEvent } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useLocale } from "@/components/LocaleProvider";
import { LEGAL } from "@/lib/legal-config";
import { useAdminApi, type PlatformSettings } from "./useAdminData";

const EMPTY = { host: LEGAL.mailHost as string, port: "465", user: LEGAL.supportEmail as string, password: "" };

/** Ящик, с которого сайт отправляет коды, счета и предупреждения. Пароль после сохранения не показывается. */
export function MailCard({ data, onChange }: { data: PlatformSettings; onChange: (next: PlatformSettings) => void }) {
  const { t } = useLocale();
  const api = useAdminApi();
  const { mail } = data;
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function act(body: object, done = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onChange(await api<PlatformSettings>("/api/admin/settings", body));
      setNotice(done);
      setForm(EMPTY);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: HTMLInputElement }) => setForm({ ...form, [key]: e.target.value }),
  });

  return (
    <section className="card">
      <h2>
        {t("mail.title")} <span className={mail.enabled ? "tag ok" : "tag warn"}>{t(mail.enabled ? "auto.on" : "auto.off")}</span>
      </h2>
      <p className="muted card-hint">{t("mail.hint")}</p>
      {mail.enabled ? (
        <div className="form-foot">
          <span>
            <b>{mail.user || "Resend"}</b>
            {mail.host ? <span className="muted small"> · {mail.host}:{mail.port}</span> : null}
            {mail.source === "server" ? <span className="muted small"> · {t("idram.fromServer")}</span> : null}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act({ action: "mail.test" }, t("mail.testSent"))}>
            {t("mail.test")}
          </button>
          {mail.source === "admin" ? (
            <ConfirmButton className="btn btn-ghost btn-sm" label={t("mail.remove")} sure={t("mail.removeSure")} disabled={busy} onConfirm={() => void act({ action: "mail.remove" })}>
              {t("mail.remove")}
            </ConfirmButton>
          ) : null}
        </div>
      ) : null}
      {mail.source === "admin" ? null : (
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void act({ action: "mail.save", ...form }, t("mail.saved"));
          }}
        >
          <div className="grid-2">
            <label className="field">
              {t("mail.user")}
              <input type="email" autoComplete="off" required {...field("user")} />
            </label>
            <label className="field">
              {t("mail.password")}
              <input type="password" autoComplete="new-password" required {...field("password")} />
            </label>
            <label className="field">
              {t("mail.host")}
              <input autoComplete="off" required {...field("host")} />
            </label>
            <label className="field">
              {t("mail.port")}
              <input inputMode="numeric" autoComplete="off" required {...field("port")} />
            </label>
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {t(busy ? "mail.checking" : "mail.save")}
          </button>
        </form>
      )}
      {notice ? <p className="banner">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
