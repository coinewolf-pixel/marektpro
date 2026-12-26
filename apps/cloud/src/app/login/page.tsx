"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function errorKey(code: string | undefined): CloudI18nKey {
  if (code === "invalid_email") return "auth.invalidEmail";
  if (code === "email_not_registered") return "auth.emailNotRegistered";
  if (code === "otp_invalid") return "auth.otpInvalid";
  if (code === "rate_limited") return "auth.rateLimited";
  return "auth.error";
}

export default function LoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [otpEmail, setOtpEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpError, setOtpError] = useState("");
  const [otpInfo, setOtpInfo] = useState("");

  async function onPasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError("");
    if (!EMAIL_RE.test(email.trim())) {
      setPasswordError(t("auth.invalidEmail"));
      return;
    }
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim(), password }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setPasswordError(t(errorKey(data.error)));
      return;
    }
    router.push("/app");
  }

  async function sendOtp() {
    setOtpError("");
    setOtpInfo("");
    if (!EMAIL_RE.test(otpEmail.trim())) {
      setOtpError(t("auth.invalidEmail"));
      return;
    }
    const res = await fetch("/api/auth/otp/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: otpEmail.trim(), purpose: "login" }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setOtpError(t(errorKey(data.error)));
      setOtpSent(false);
      return;
    }
    setOtpSent(true);
    setOtpInfo(t("auth.otpSent"));
  }

  async function verifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOtpError("");
    const res = await fetch("/api/auth/otp/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: otpEmail.trim(), code: otp, purpose: "login" }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setOtpError(t(errorKey(data.error)));
      return;
    }
    router.push("/app");
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
          <strong>MarketPro</strong>
          <LanguageSwitcher />
        </div>
        <h1 style={{ fontSize: 28 }}>{t("auth.loginTitle")}</h1>

        <form onSubmit={(event) => void onPasswordSubmit(event)}>
          <h2 style={{ fontSize: 18, marginTop: 8 }}>{t("auth.passwordLogin")}</h2>
          <label className="field">
            {t("auth.email")}
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e: { target: HTMLInputElement }) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="field">
            {t("auth.password")}
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)}
              required
            />
          </label>
          {passwordError ? <p className="error">{passwordError}</p> : null}
          <button className="btn btn-primary" type="submit">
            {t("auth.submitLogin")}
          </button>
          <p style={{ marginTop: 8 }}>
            <Link href="/forgot">{t("auth.forgotLink")}</Link>
          </p>
        </form>

        <a className="btn btn-ghost" href="/api/auth/google" style={{ marginTop: 8 }}>
          {t("auth.google")}
        </a>

        <form onSubmit={(event) => void verifyOtp(event)} style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 18 }}>{t("auth.otpLogin")}</h2>
          <p className="muted">{t("auth.otpLoginHint")}</p>
          <label className="field">
            {t("auth.email")}
            <input
              type="email"
              autoComplete="email"
              value={otpEmail}
              onChange={(e: { target: HTMLInputElement }) => setOtpEmail(e.target.value)}
              required
            />
          </label>
          <button className="btn btn-ghost" type="button" onClick={() => void sendOtp()}>
            {otpSent ? t("auth.resendCode") : t("auth.sendOtp")}
          </button>
          {otpSent ? (
            <>
              <label className="field">
                {t("auth.otp")}
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={12}
                  value={otp}
                  onChange={(e: { target: HTMLInputElement }) => setOtp(e.target.value)}
                  required
                />
              </label>
              <button className="btn btn-navy" type="submit">
                {t("auth.verifyOtp")}
              </button>
            </>
          ) : null}
          {otpInfo ? <p className="muted">{otpInfo}</p> : null}
          {otpError ? <p className="error">{otpError}</p> : null}
        </form>

        <p>
          {t("auth.noAccount")} <Link href="/register">{t("nav.register")}</Link>
        </p>
      </div>
    </div>
  );
}
