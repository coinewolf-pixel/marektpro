"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";

export default function LoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ loginId, password }),
    });
    if (!res.ok) {
      setError(t("auth.error"));
      return;
    }
    router.push("/app");
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={onSubmit}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
          <strong>MarketPro</strong>
          <LanguageSwitcher />
        </div>
        <h1 style={{ fontSize: 28 }}>{t("auth.loginTitle")}</h1>
        <label className="field">
          {t("auth.loginId")}
          <input value={loginId} onChange={(e: any) => setLoginId((e.target as HTMLInputElement).value)} required />
        </label>
        <label className="field">
          {t("auth.password")}
          <input
            type="password"
            value={password}
            onChange={(e: any) => setPassword((e.target as HTMLInputElement).value)}
            required
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit">
          {t("auth.submitLogin")}
        </button>
        <a className="btn btn-ghost" href="/api/auth/google" style={{ marginTop: 8 }}>
          {t("auth.google")}
        </a>
        <label className="field">
          {t("auth.otp")}
          <input value={otp} onChange={(e: any) => setOtp((e.target as HTMLInputElement).value)} />
        </label>
        <button
          className="btn btn-ghost"
          type="button"
          onClick={() =>
            void fetch("/api/auth/otp/send", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ email: loginId, purpose: "login" }),
            }).then((res) => setOtpSent(res.ok))
          }
        >
          {t("auth.sendOtp")}
        </button>
        {otpSent ? (
          <button
            className="btn btn-navy"
            type="button"
            onClick={() =>
              void fetch("/api/auth/otp/verify", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: loginId, code: otp, purpose: "login" }),
              }).then((res) => {
                if (res.ok) router.push("/app");
                else setError(t("auth.otpInvalid"));
              })
            }
          >
            {t("auth.verifyOtp")}
          </button>
        ) : null}
        <p>
          {t("auth.noAccount")} <Link href="/register">{t("nav.register")}</Link>
        </p>
      </form>
    </div>
  );
}
