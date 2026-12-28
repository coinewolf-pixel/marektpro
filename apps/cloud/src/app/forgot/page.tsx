"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { AuthCard } from "@/components/AuthCard";
import { useLocale } from "@/components/LocaleProvider";
import { SupportButton } from "@/components/SupportButton";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function errorKey(code: string | undefined): CloudI18nKey {
  if (code === "invalid_email") return "auth.invalidEmail";
  if (code === "otp_invalid") return "auth.otpInvalid";
  if (code === "link_invalid") return "password.linkInvalid";
  if (code === "weak_password") return "auth.weakPassword";
  if (code === "rate_limited") return "auth.rateLimited";
  if (code === "mail_unavailable") return "mail.unavailable";
  return "common.error";
}

export default function ForgotPasswordPage() {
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
    setKey(new URLSearchParams(window.location.hash.slice(1)).get("key") ?? "");
  }, []);

  async function sendCode(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setError("");
    if (!EMAIL_RE.test(email.trim())) {
      setError(t("auth.invalidEmail"));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), purpose: "recovery" }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(t(errorKey(data.error)));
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
      const res = await fetch("/api/auth/password/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(key ? { key, password } : { email: email.trim(), code, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(t(errorKey(data.error)));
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
        minLength={6}
        value={password}
        onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)}
        required
      />
    </label>
  );

  return (
    <AuthCard title={t("auth.forgotTitle")}>

      {done ? (
        <>
          <p>{t("auth.resetDone")}</p>
          <Link className="btn btn-primary" href="/login">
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
          <p className="muted">{t("auth.forgotHint")}</p>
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

      {!done && !key ? (
        <div className="forgot-help">
          <p className="muted small">{t("password.noMail")}</p>
          <SupportButton label={t("app.support")} className="btn btn-ghost btn-sm" />
        </div>
      ) : null}
      <p>
        <Link href="/login">{t("auth.backToLogin")}</Link>
      </p>
    </AuthCard>
  );
}
