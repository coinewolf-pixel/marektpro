"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RETAIL_INDUSTRIES } from "@marketpro/shared";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";

export default function RegisterPage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    storeName: "",
    ownerName: "",
    phone: "",
    email: "",
    password: "",
    taxRegime: "turnover",
    defaultDep: 1,
    tin: "",
    consent: false,
  });
  const [industries, setIndustries] = useState<string[]>(["grocery"]);
  const [allIndustries, setAllIndustries] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!form.consent) {
      setError(t("auth.consentRequired"));
      return;
    }
    if (!form.phone && !form.email) {
      setError(t("auth.loginRequired"));
      return;
    }
    if (!allIndustries && industries.length === 0) {
      setError(t("settings.industriesRequired"));
      return;
    }
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, industries, allIndustries }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      const map: Record<string, string> = {
        tin_taken: t("auth.tinTaken"),
        phone_taken: t("auth.phoneTaken"),
        email_taken: t("auth.emailTaken"),
        weak_password: t("auth.weakPassword"),
        consent_required: t("auth.consentRequired"),
        login_required: t("auth.loginRequired"),
      };
      setError(map[data.error || ""] || t("common.error"));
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
        <h1 style={{ fontSize: 28 }}>{t("auth.registerTitle")}</h1>
        <label className="field">
          {t("auth.storeName")}
          <input value={form.storeName} onChange={(e: any) => set("storeName", (e.target as HTMLInputElement).value)} required />
        </label>
        <label className="field">
          {t("auth.ownerName")}
          <input value={form.ownerName} onChange={(e: any) => set("ownerName", (e.target as HTMLInputElement).value)} required />
        </label>
        <label className="field">
          {t("auth.phone")}
          <input value={form.phone} onChange={(e: any) => set("phone", (e.target as HTMLInputElement).value)} />
        </label>
        <label className="field">
          {t("auth.email")}
          <input value={form.email} onChange={(e: any) => set("email", (e.target as HTMLInputElement).value)} />
        </label>
        <label className="field">
          {t("auth.tin")}
          <input value={form.tin} onChange={(e: any) => set("tin", (e.target as HTMLInputElement).value)} />
        </label>
        <label className="field">
          {t("auth.password")}
          <input
            type="password"
            value={form.password}
            onChange={(e: any) => set("password", (e.target as HTMLInputElement).value)}
            required
          />
        </label>
        <label className="field">
          {t("auth.taxRegime")}
          <select value={form.taxRegime} onChange={(e: any) => set("taxRegime", (e.target as HTMLSelectElement).value)}>
            <option value="turnover">{t("auth.taxTurnover")}</option>
            <option value="vat">{t("auth.taxVat")}</option>
            <option value="micro">{t("auth.taxMicro")}</option>
          </select>
        </label>
        <label className="field">
          {t("auth.defaultDep")}
          <input
            type="number"
            min={1}
            value={form.defaultDep}
            onChange={(e: any) => set("defaultDep", Number((e.target as HTMLInputElement).value))}
          />
        </label>
        <div className="field">
          <strong>{t("settings.industries")}</strong>
          <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={allIndustries} onChange={(e: { target: HTMLInputElement }) => setAllIndustries(e.target.checked)} />
            {t("settings.allIndustries")}
          </label>
          <p className="muted">{t("settings.allIndustriesHelp")}</p>
          {RETAIL_INDUSTRIES.map((row) => (
            <label key={row.id} className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                disabled={allIndustries}
                checked={allIndustries || industries.includes(row.id)}
                onChange={(e: { target: HTMLInputElement }) => {
                  setIndustries((prev) => (e.target.checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)));
                }}
              />
              {locale === "hy" ? row.nameHy : row.nameRu}
            </label>
          ))}
        </div>
        <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <input
            type="checkbox"
            checked={form.consent}
            onChange={(e: any) => set("consent", (e.target as HTMLInputElement).checked)}
          />
          <span>
            {t("auth.consent")}{" "}
            <Link href="/legal/offer">{t("footer.offer")}</Link> · <Link href="/legal/terms">{t("footer.terms")}</Link> ·{" "}
            <Link href="/legal/privacy">{t("footer.privacy")}</Link> · <Link href="/legal/personal-data">{t("footer.personalData")}</Link>
          </span>
        </label>
        {error ? <p className="error">{error}</p> : null}
        <a className="btn btn-ghost" href="/api/auth/google">
          {t("auth.google")}
        </a>
        <button className="btn btn-primary" type="submit">
          {t("auth.submitRegister")}
        </button>
        <p>
          {t("auth.haveAccount")} <Link href="/login">{t("nav.login")}</Link>
        </p>
      </form>
    </div>
  );
}
