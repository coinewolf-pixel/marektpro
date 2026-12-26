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
      setError(t("error.forbidden"));
      return;
    }
    router.push("/admin");
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={(e: FormEvent) => void onSubmit(e)}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
          <strong>MarketPro Admin</strong>
          <LanguageSwitcher />
        </div>
        <h1 style={{ fontSize: 28 }}>{t("admin.loginTitle")}</h1>
        <label className="field">
          {t("auth.email")}
          <input value={email} onChange={(e: { target: HTMLInputElement }) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          {t("auth.password")}
          <input type="password" value={password} onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit">
          {t("auth.submitLogin")}
        </button>
      </form>
    </div>
  );
}
