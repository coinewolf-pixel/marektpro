"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthCard } from "@/components/AuthCard";
import { useLocale } from "@/components/LocaleProvider";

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
    <AuthCard title={t("admin.loginTitle")} brand="Admin">
      <form onSubmit={(e: FormEvent) => void onSubmit(e)}>
        <label className="field">
          {t("auth.email")}
          <input type="email" autoComplete="username" value={email} onChange={(e: { target: HTMLInputElement }) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          {t("auth.password")}
          <input type="password" autoComplete="current-password" value={password} onChange={(e: { target: HTMLInputElement }) => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary btn-wide" type="submit">
          {t("auth.submitLogin")}
        </button>
        <p>
          <Link href="/admin/forgot">{t("auth.forgotLink")}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
