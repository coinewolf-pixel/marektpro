"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function errorKey(code: string | undefined): CloudI18nKey {
  if (code === "invalid_email") return "auth.invalidEmail";
  if (code === "otp_invalid") return "auth.otpInvalid";
  if (code === "weak_password") return "auth.weakPassword";
  if (code === "rate_limited") return "auth.rateLimited";
  return "common.error";
}

export default function ForgotPasswordPage() {
  const { t } = useLocale();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
        body: JSON.stringify({ email: email.trim(), code, password }),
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

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
          <strong>MarketPro</strong>
          <LanguageSwitcher />
        </div>
        <h1 style={{ fontSize: 28 }}>{t("auth.forgotTitle")}</h1>

        {done ? (
          <>
            <p>{t("auth.resetDone")}</p>
            <Link className="btn btn-primary" href="/login">
              {t("auth.backToLogin")}
            </Link>
          </>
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
            {error ? <p className="error">{error}</p> : null}
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {t("auth.resetSubmit")}
            </button>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void sendCode()} style={{ marginTop: 8 }}>
              {t("auth.resendCode")}
            </button>
          </form>
        )}

        <p style={{ marginTop: 16 }}>
          <Link href="/login">{t("auth.backToLogin")}</Link>
        </p>
      </div>
    </div>
  );
}
