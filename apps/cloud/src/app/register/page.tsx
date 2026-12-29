"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthCard } from "@/components/AuthCard";
import { IndustryPicker } from "@/components/IndustryPicker";
import { useLocale } from "@/components/LocaleProvider";
import type { CloudI18nKey } from "@/lib/i18n";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapError(code: string | undefined, t: (key: CloudI18nKey) => string): string {
  const map: Record<string, CloudI18nKey> = {
    tin_taken: "auth.tinTaken",
    tin_format: "auth.tinFormat",
    phone_taken: "auth.phoneTaken",
    email_taken: "auth.emailTaken",
    weak_password: "auth.weakPassword",
    consent_required: "auth.consentRequired",
    login_required: "auth.loginRequired",
    invalid_email: "auth.invalidEmail",
    otp_invalid: "auth.otpInvalid",
    otp_required: "auth.otpRequired",
    rate_limited: "auth.rateLimited",
    mail_unavailable: "mail.unavailable",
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
  const [allIndustries, setAllIndustries] = useState(true);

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
        locale,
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

  if (!googleReady) return <AuthCard title={t("auth.registerTitle")}>{null}</AuthCard>;

  const text = (key: "storeName" | "ownerName" | "email" | "phone" | "tin" | "password", label: string, props: Record<string, unknown> = {}) => (
    <label className="field">
      {label}
      <input value={form[key]} onChange={(e: { target: HTMLInputElement }) => set(key, e.target.value)} {...props} />
    </label>
  );

  return (
    <AuthCard title={t("auth.registerTitle")} wide={step === 1}>
      <p className="muted">{t(googleMode ? "auth.googleRegister" : "auth.registerOtpHint")}</p>
      <form onSubmit={(event) => void onSubmit(event)}>
        {step === 1 ? (
          <>
            <div className="grid-2 tight">
              {text("storeName", t("auth.storeName"), { required: true })}
              {text("ownerName", t("auth.ownerName"), { required: true, autoComplete: "name" })}
              {text("email", t("auth.email"), { type: "email", autoComplete: "email", readOnly: googleMode, required: true })}
              {googleMode ? null : text("password", t("auth.password"), { type: "password", autoComplete: "new-password", minLength: 6, required: true })}
              {text("phone", t("auth.phoneOptional"), { type: "tel", autoComplete: "tel" })}
              {text("tin", t("auth.tin"), { inputMode: "numeric", maxLength: 8 })}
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
                <input type="number" min={1} value={form.defaultDep} onChange={(e: { target: HTMLInputElement }) => set("defaultDep", Number(e.target.value))} />
              </label>
            </div>
            <IndustryPicker all={allIndustries} chosen={industries} onAll={setAllIndustries} onChosen={setIndustries} />
            <label className="check consent">
              <input type="checkbox" checked={form.consent} onChange={(e: { target: HTMLInputElement }) => set("consent", e.target.checked)} />
              <span>
                {t("auth.consent")} <Link href="/legal/offer">{t("footer.offer")}</Link>, <Link href="/legal/terms">{t("footer.terms")}</Link>,{" "}
                <Link href="/legal/privacy">{t("footer.privacy")}</Link>, <Link href="/legal/personal-data">{t("footer.personalData")}</Link>
              </span>
            </label>
          </>
        ) : (
          <>
            <p className="muted">
              {t("auth.otpSent")}: <b>{form.email}</b>
            </p>
            <label className="field">
              {t("auth.otp")}
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={12}
                value={code}
                onChange={(e: { target: HTMLInputElement }) => setCode(e.target.value)}
                required
              />
            </label>
          </>
        )}

        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary btn-wide" type="submit">
          {googleMode ? t("auth.submitRegister") : step === 1 ? t("auth.sendVerifyCode") : t("auth.confirmCreateStore")}
        </button>
        {step === 1 ? (
          googleMode ? null : (
            <a className="btn btn-ghost btn-wide" href="/api/auth/google">
              {t("auth.google")}
            </a>
          )
        ) : (
          <div className="auth-links">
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
          </div>
        )}
        <p className="auth-foot">
          {t("auth.haveAccount")} <Link href="/login">{t("nav.login")}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
