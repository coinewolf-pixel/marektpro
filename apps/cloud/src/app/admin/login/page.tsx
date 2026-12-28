"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";

export default function AdminLoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      setError(t(res.status === 429 ? "admin.loginWait" : "admin.loginWrong"));
      return;
    }
    router.push("/admin");
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={(e: FormEvent) => void onSubmit(e)}>
        <div className="page-head">
          <strong>MarketPro Admin</strong>
          <LanguageSwitcher />
        </div>
        <h1>{t("admin.loginTitle")}</h1>
        <label className="field">
          {t("auth.email")}
          <input type="email" autoComplete="username" value={email} onChange={(e: { target: HTMLInputElement }) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          {t("auth.password")}
          <input type="password" autoComplete="current-password" value={password} onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit">
          {t("auth.submitLogin")}
        </button>
      </form>
    </div>
  );
}
