"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { AuthCard } from "@/components/AuthCard";
import { useLocale } from "@/components/LocaleProvider";
import { SupportButton } from "@/components/SupportButton";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Flow {
  title: CloudI18nKey;
  hint: CloudI18nKey;
  done: CloudI18nKey;
  weak: CloudI18nKey;
  minLength: number;
  login: string;
  send: (email: string) => [url: string, body: object];
  reset: string;
}

const SHOP: Flow = {
  title: "auth.forgotTitle",
  hint: "auth.forgotHint",
  done: "auth.resetDone",
  weak: "auth.weakPassword",
  minLength: 6,
  login: "/login",
  send: (email) => ["/api/auth/otp/send", { email, purpose: "recovery" }],
  reset: "/api/auth/password/reset",
};
const ADMIN: Flow = {
  title: "admin.passwordTitle",
  hint: "admin.passwordHint",
  done: "admin.passwordDone",
  weak: "admin.passwordWeak",
  minLength: 10,
  login: "/admin/login",
  send: (email) => ["/api/admin/password", { email }],
  reset: "/api/admin/password",
};

function errorKey(code: string | undefined, flow: Flow): CloudI18nKey {
  if (code === "invalid_email") return "auth.invalidEmail";
  if (code === "otp_invalid") return "auth.otpInvalid";
  if (code === "link_invalid") return "password.linkInvalid";
  if (code === "weak_password") return flow.weak;
  if (code === "rate_limited") return "auth.rateLimited";
  if (code === "mail_unavailable") return "mail.unavailable";
  return "common.error";
}

/** Новый пароль по коду из письма: для магазина или для /admin. У магазина ещё и по ссылке от поддержки. */
export function PasswordReset({ admin = false }: { admin?: boolean }) {
  const flow = admin ? ADMIN : SHOP;
  const { t } = useLocale();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  /** Ключ из ссылки, которую прислала поддержка или владелец: письмо и код тогда не нужны. */
  const [key, setKey] = useState("");
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!admin) setKey(new URLSearchParams(window.location.hash.slice(1)).get("key") ?? "");
  }, [admin]);

  async function sendCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setError("");
    if (!EMAIL_RE.test(email.trim())) {
      setError(t("auth.invalidEmail"));
      return;
    }
    setBusy(true);
    try {
      const [url, body] = flow.send(email.trim());
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(t(errorKey(data.error, flow)));
        return;
      }
      setSent(true);
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await fetch(flow.reset, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(key ? { key, password } : { email: email.trim(), code, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(t(errorKey(data.error, flow)));
        return;
      }
      setDone(true);
    } finally {
      setBusy(false);
    }
  }

  const passwordField = (
    <label className="field">
      {t("auth.newPassword")}
      <input
        type="password"
        autoComplete="new-password"
        minLength={flow.minLength}
        value={password}
        onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)}
        required
      />
    </label>
  );

  return (
    <AuthCard title={t(flow.title)} brand={admin ? "Admin" : undefined}>
      {done ? (
        <>
          <p>{t(flow.done)}</p>
          <Link className="btn btn-primary" href={flow.login}>
            {t("auth.backToLogin")}
          </Link>
        </>
      ) : key ? (
        <form onSubmit={(event) => void resetPassword(event)}>
          <p className="muted">{t("password.choose")}</p>
          {passwordField}
          {error ? <p className="error">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {t("auth.resetSubmit")}
          </button>
        </form>
      ) : !sent ? (
        <form onSubmit={(event) => void sendCode(event)}>
          <p className="muted">{t(flow.hint)}</p>
          <label className="field">
            {t("auth.email")}
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e: { target: HTMLInputElement }) => setEmail(e.target.value)}
              required
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {t("auth.sendOtp")}
          </button>
        </form>
      ) : (
        <form onSubmit={(event) => void resetPassword(event)}>
          <p className="muted">{t("auth.otpSent")}</p>
          <label className="field">
            {t("auth.otp")}
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={code}
              onChange={(e: { target: HTMLInputElement }) => setCode(e.target.value)}
              required
            />
          </label>
          {passwordField}
          {error ? <p className="error">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {t("auth.resetSubmit")}
          </button>
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void sendCode()}>
            {t("auth.resendCode")}
          </button>
        </form>
      )}

      {!done && !key && !admin ? (
        <div className="forgot-help">
          <p className="muted small">{t("password.noMail")}</p>
          <SupportButton label={t("app.support")} className="btn btn-ghost btn-sm" />
        </div>
      ) : null}
      {done ? null : (
        <p>
          <Link href={flow.login}>{t("auth.backToLogin")}</Link>
        </p>
      )}
    </AuthCard>
  );
}
