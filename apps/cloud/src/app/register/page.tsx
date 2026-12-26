"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RETAIL_INDUSTRIES } from "@marketpro/shared";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapError(code: string | undefined, t: (key: CloudI18nKey) => string): string {
  const map: Record<string, CloudI18nKey> = {
    tin_taken: "auth.tinTaken",
    phone_taken: "auth.phoneTaken",
    email_taken: "auth.emailTaken",
    weak_password: "auth.weakPassword",
    consent_required: "auth.consentRequired",
    login_required: "auth.loginRequired",
    invalid_email: "auth.invalidEmail",
    otp_invalid: "auth.otpInvalid",
    otp_required: "auth.otpRequired",
    rate_limited: "auth.rateLimited",
  };
  return t(map[code || ""] || "common.error");
}

export default function RegisterPage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [googleMode, setGoogleMode] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState<1 | 2>(1);
  const [code, setCode] = useState("");
  const [googleReady, setGoogleReady] = useState(true);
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

  useEffect(() => {
    const google = new URLSearchParams(window.location.search).get("google") === "1";
    setGoogleMode(google);
    if (!google) {
      setGoogleReady(true);
      return;
    }
    void fetch("/api/auth/google/pending")
      .then(async (res) => {
        if (!res.ok) {
          setGoogleReady(true);
          return;
        }
        const data = (await res.json()) as { email?: string; name?: string };
        setForm((prev) => ({
          ...prev,
          email: data.email || prev.email,
          ownerName: prev.ownerName || data.name || "",
        }));
        setGoogleReady(true);
      })
      .catch(() => setGoogleReady(true));
  }, []);

  function validateStep1(): boolean {
    if (!form.consent) {
      setError(t("auth.consentRequired"));
      return false;
    }
    if (!EMAIL_RE.test(form.email.trim())) {
      setError(t("auth.invalidEmail"));
      return false;
    }
    if (!googleMode && form.password.length < 6) {
      setError(t("auth.weakPassword"));
      return false;
    }
    if (!allIndustries && industries.length === 0) {
      setError(t("settings.industriesRequired"));
      return false;
    }
    return true;
  }

  async function sendCode() {
    setError("");
    if (!validateStep1()) return;
    const res = await fetch("/api/auth/register/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, email: form.email.trim(), industries, allIndustries }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(mapError(data.error, t));
      return;
    }
    setStep(2);
  }

  async function createStore(payloadCode?: string) {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...form,
        email: form.email.trim(),
        industries,
        allIndustries,
        code: payloadCode,
      }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(mapError(data.error, t));
      return;
    }
    router.push("/app");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (googleMode) {
      if (!validateStep1()) return;
      await createStore();
      return;
    }
    if (step === 1) {
      await sendCode();
      return;
    }
    if (!code.replace(/\s+/g, "")) {
      setError(t("auth.otpRequired"));
      return;
    }
    await createStore(code);
  }

  if (!googleReady) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <strong>MarketPro</strong>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={(event) => void onSubmit(event)}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
          <strong>MarketPro</strong>
          <LanguageSwitcher />
        </div>
        <h1 style={{ fontSize: 28 }}>{t("auth.registerTitle")}</h1>
        {googleMode ? <p className="muted">{t("auth.googleRegister")}</p> : <p className="muted">{t("auth.registerOtpHint")}</p>}

        {step === 1 ? (
          <>
            <label className="field">
              {t("auth.storeName")}
              <input value={form.storeName} onChange={(e: { target: HTMLInputElement }) => set("storeName", e.target.value)} required />
            </label>
            <label className="field">
              {t("auth.ownerName")}
              <input value={form.ownerName} onChange={(e: { target: HTMLInputElement }) => set("ownerName", e.target.value)} required />
            </label>
            <label className="field">
              {t("auth.email")}
              <input
                type="email"
                autoComplete="email"
                value={form.email}
                readOnly={googleMode}
                onChange={(e: { target: HTMLInputElement }) => set("email", e.target.value)}
                required
              />
            </label>
            <label className="field">
              {t("auth.phoneOptional")}
              <input value={form.phone} onChange={(e: { target: HTMLInputElement }) => set("phone", e.target.value)} />
            </label>
            <label className="field">
              {t("auth.tin")}
              <input value={form.tin} onChange={(e: { target: HTMLInputElement }) => set("tin", e.target.value)} />
            </label>
            {googleMode ? null : (
              <label className="field">
                {t("auth.password")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e: { target: HTMLInputElement }) => set("password", e.target.value)}
                  required
                />
              </label>
            )}
            <label className="field">
              {t("auth.taxRegime")}
              <select value={form.taxRegime} onChange={(e: { target: HTMLSelectElement }) => set("taxRegime", e.target.value)}>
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
                onChange={(e: { target: HTMLInputElement }) => set("defaultDep", Number(e.target.value))}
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
                onChange={(e: { target: HTMLInputElement }) => set("consent", e.target.checked)}
              />
              <span>
                {t("auth.consent")}{" "}
                <Link href="/legal/offer">{t("footer.offer")}</Link> · <Link href="/legal/terms">{t("footer.terms")}</Link> ·{" "}
                <Link href="/legal/privacy">{t("footer.privacy")}</Link> · <Link href="/legal/personal-data">{t("footer.personalData")}</Link>
              </span>
            </label>
          </>
        ) : (
          <>
            <p className="muted">
              {t("auth.otpSent")} {form.email}
            </p>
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
            <button className="btn btn-ghost" type="button" onClick={() => void sendCode()}>
              {t("auth.resendCode")}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setStep(1);
                setCode("");
                setError("");
              }}
            >
              {t("auth.changeEmail")}
            </button>
          </>
        )}

        {error ? <p className="error">{error}</p> : null}
        {googleMode || step === 1 ? (
          <a className="btn btn-ghost" href="/api/auth/google">
            {t("auth.google")}
          </a>
        ) : null}
        <button className="btn btn-primary" type="submit" style={{ marginTop: 12 }}>
          {googleMode ? t("auth.submitRegister") : step === 1 ? t("auth.sendVerifyCode") : t("auth.confirmCreateStore")}
        </button>
        <p>
          {t("auth.haveAccount")} <Link href="/login">{t("nav.login")}</Link>
        </p>
      </form>
    </div>
  );
}
