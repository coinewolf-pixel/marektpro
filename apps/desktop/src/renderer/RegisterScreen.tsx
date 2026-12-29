import { useEffect, useRef, useState } from "react";
import type { Locale } from "@marketpro/shared";
import type { CloudPage } from "../shared/cloud-url";
import type { RegisterInput } from "../shared/types";
import { HelpButton } from "./HelpPanel";
import { dt, type DesktopI18nKey } from "./i18n";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";
import { useDeviceAction } from "./useDeviceAction";

const DOCUMENTS: Array<[CloudPage, DesktopI18nKey]> = [
  ["offer", "reg.offer"],
  ["terms", "reg.terms"],
  ["privacy", "reg.privacy"],
  ["personalData", "reg.personalData"],
];
const CODE_LENGTH = 6;

/**
 * Новый магазин прямо на кассе, на телефоне и на компьютере: пять полей, код из письма, и касса уже подключена.
 * Всё остальное (ՀՎՀՀ, филиалы, сотрудники) заполняется позже в кабинете.
 */
export function RegisterScreen({ locale, onLocale, cloudUrl, onDone, onBack }: {
  locale: Locale;
  onLocale: (locale: Locale) => void;
  cloudUrl: string;
  /** Магазин создан и касса подключена. */
  onDone: () => Promise<void>;
  /** К входу; почта передаётся, если магазин уже создан. */
  onBack: (email?: string) => void;
}) {
  const api = window.marketpro;
  const firstRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({ storeName: "", ownerName: "", email: "", password: "", phone: "", consent: false });
  const [shown, setShown] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [created, setCreated] = useState(false);
  const { busy, error, run } = useDeviceAction(locale);

  useEffect(() => {
    (sent ? codeRef : firstRef).current?.focus();
  }, [sent]);

  const input = (): RegisterInput => ({ ...form, locale, cloudUrl });
  const sendCode = () =>
    void run(async () => {
      await api.registerStart(input());
      setCode("");
      setSent(true);
    });
  const create = (value: string) =>
    void run(async () => {
      // связь могла пропасть после создания: второй раз магазин не создаём, а только входим
      if (!created) await api.registerStore({ ...input(), code: value });
      setCreated(true);
      await api.activateAccount({ loginId: form.email.trim(), password: form.password, cloudUrl });
      await onDone();
    });

  const field = (key: "storeName" | "ownerName" | "email" | "phone", label: DesktopI18nKey, props: Record<string, unknown> = {}) => (
    <label>
      {dt(locale, label)}
      <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
    </label>
  );

  return (
    <div className="auth-screen" data-focus-lock="true">
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <h1>{dt(locale, "reg.title")}</h1>
            <p className="muted">{sent ? dt(locale, "reg.codeSent").replace("{email}", form.email.trim()) : dt(locale, "reg.subtitle")}</p>
          </div>
          <div className="prefs"><HelpButton locale={locale} /><ThemeToggle locale={locale} /><LanguageToggle locale={locale} onChange={onLocale} /></div>
        </div>
        <form
          className="auth-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (sent) create(code);
            else sendCode();
          }}
        >
          {sent ? (
            <label>
              {dt(locale, "reg.code")}
              <input
                id="reg-code"
                ref={codeRef}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
                  setCode(next);
                  // шестая цифра введена: ждать ещё одного нажатия незачем
                  if (next.length === CODE_LENGTH && next !== code) create(next);
                }}
              />
            </label>
          ) : (
            <>
              {field("storeName", "reg.store", { ref: firstRef, required: true, maxLength: 120, enterKeyHint: "next" })}
              {field("ownerName", "reg.owner", { required: true, maxLength: 120, autoComplete: "name", enterKeyHint: "next" })}
              {field("email", "auth.email", { type: "email", required: true, autoComplete: "email", autoCapitalize: "none", enterKeyHint: "next" })}
              <label>
                {dt(locale, "reg.password")}
                <span className="with-button">
                  <input
                    type={shown ? "text" : "password"}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                  <button type="button" onClick={() => setShown(!shown)}>{dt(locale, shown ? "reg.hide" : "reg.show")}</button>
                </span>
              </label>
              {field("phone", "reg.phone", { type: "tel", autoComplete: "tel", maxLength: 30 })}
              <label className="check consent">
                <input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
                <span>{dt(locale, "reg.consent")}</span>
              </label>
              <div className="documents">
                {DOCUMENTS.map(([page, label]) => (
                  <button key={page} type="button" className="ghost" onClick={() => void run(() => api.openCloudPage(page, cloudUrl))}>{dt(locale, label)}</button>
                ))}
              </div>
            </>
          )}
          {error && <div className="error" role="alert">{error}</div>}
          <button className="primary" type="submit" disabled={busy || (sent ? code.length < CODE_LENGTH && !created : !form.consent)}>
            {dt(locale, busy ? "reg.wait" : created ? "auth.submit" : sent ? "reg.create" : "reg.send")}
          </button>
          {sent && !created && (
            <div className="auth-links">
              <button className="ghost" type="button" disabled={busy} onClick={sendCode}>{dt(locale, "reg.again")}</button>
              <button className="ghost" type="button" disabled={busy} onClick={() => setSent(false)}>{dt(locale, "reg.edit")}</button>
            </div>
          )}
        </form>
        <button className="ghost" type="button" disabled={busy} onClick={() => onBack(created ? form.email.trim() : undefined)}>{dt(locale, "reg.haveAccount")}</button>
      </div>
    </div>
  );
}
