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
        <p>
          {t("auth.noAccount")} <Link href="/register">{t("nav.register")}</Link>
        </p>
      </form>
    </div>
  );
}
