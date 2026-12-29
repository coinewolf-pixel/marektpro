import { tillName } from "@marketpro/shared";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@marketpro/shared";
import { onPhone } from "./Camera";
import type { DesktopLoginResult, UserRecord } from "../shared/types";
import { HelpButton } from "./HelpPanel";
import { dt } from "./i18n";
import { ThemeToggle } from "./ThemeToggle";
import { deviceErrorText } from "./useDeviceAction";

const PIN_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"] as const;

export function LanguageToggle({ locale, onChange }: { locale: Locale; onChange: (locale: Locale) => void }) {
  return (
    <div className="lang">
      <button className={locale === "hy" ? "active" : ""} type="button" aria-pressed={locale === "hy"} onClick={() => onChange("hy")}>
        {dt(locale, "lang.hy")}
      </button>
      <button className={locale === "ru" ? "active" : ""} type="button" aria-pressed={locale === "ru"} onClick={() => onChange("ru")}>
        {dt(locale, "lang.ru")}
      </button>
    </div>
  );
}

export function ActivateScreen({
  locale,
  onLocale,
  defaultUrl,
  onActivated,
}: {
  locale: Locale;
  onLocale: (locale: Locale) => void;
  defaultUrl: string;
  onActivated: () => Promise<void>;
}) {
  const api = window.marketpro;
  const emailRef = useRef<HTMLInputElement>(null);
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [cloudUrl, setCloudUrl] = useState(defaultUrl || "https://marketpro.am");
  const [showServer, setShowServer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<DesktopLoginResult | null>(null);
  const [branchId, setBranchId] = useState("");
  const [terminalId, setTerminalId] = useState("");

  useEffect(() => {
    emailRef.current?.focus();
  }, [choice]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.activateAccount({ loginId, password, cloudUrl, branchId: branchId || undefined, terminalId: terminalId || undefined });
      if (result.needsChoice && result.login) {
        setChoice(result.login);
        setBranchId(result.login.branches[0]?.id ?? "");
        const firstFree = result.login.terminals.find((t) => !t.deviceId) ?? result.login.terminals[0];
        setTerminalId(firstFree?.id ?? "");
        return;
      }
      await onActivated();
    } catch (err) {
      setError(deviceErrorText(locale, err instanceof Error ? err.message : ""));
    } finally {
      setBusy(false);
    }
  };

  const bind = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.bindChoice({ branchId, terminalId });
      await onActivated();
    } catch (err) {
      setError(deviceErrorText(locale, err instanceof Error ? err.message : ""));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen" data-focus-lock="true">
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <h1>{dt(locale, "auth.title")}</h1>
            <p className="muted">{dt(locale, "auth.subtitle")}</p>
          </div>
          <div className="prefs"><HelpButton locale={locale} onClosed={() => emailRef.current?.focus()} /><ThemeToggle locale={locale} /><LanguageToggle locale={locale} onChange={onLocale} /></div>
        </div>
        {!choice ? (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <label>
              {dt(locale, "auth.email")}
              <input
                id="login-email"
                ref={emailRef}
                type="email"
                autoComplete="username"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
              />
            </label>
            <label>
              {dt(locale, "auth.password")}
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="ghost" type="button" onClick={() => setShowServer((v) => !v)}>
              {dt(locale, "auth.serverToggle")}
            </button>
            {showServer && (
              <label>
                {dt(locale, "auth.serverUrl")}
                <input id="login-server" value={cloudUrl} onChange={(e) => setCloudUrl(e.target.value)} />
              </label>
            )}
            {error && <div className="error">{error}</div>}
            <button className="primary" type="submit" disabled={busy}>
              {dt(locale, "auth.submit")}
            </button>
            <p className="muted">{dt(locale, "auth.sameAccount")}</p>
            <div className="auth-links">
              <button className="ghost" type="button" onClick={() => void api.openCloudPage("forgot", cloudUrl)}>
                {dt(locale, "auth.forgot")}
              </button>
              {/* правила Google Play: приложение не ведёт туда, где платят мимо магазина, а регистрация ведёт к тарифам */}
              <button className="ghost" type="button" onClick={() => void api.openCloudPage(onPhone() ? "privacy" : "register", cloudUrl)}>
                {dt(locale, onPhone() ? "help.privacy" : "auth.register")}
              </button>
            </div>
          </form>
        ) : (
          <div className="auth-form">
            <h2>{dt(locale, "auth.chooseSeat")}</h2>
            <label>
              {dt(locale, "auth.branch")}
              <select
                id="login-branch"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  const next = choice.terminals.find((t) => t.branchId === e.target.value);
                  setTerminalId(next?.id ?? "");
                }}
              >
                {choice.branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} · {branch.publicId}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {dt(locale, "auth.terminal")}
              <select id="login-terminal" value={terminalId} onChange={(e) => setTerminalId(e.target.value)}>
                {choice.terminals
                  .filter((terminal) => !branchId || terminal.branchId === branchId)
                  .map((terminal) => (
                    <option key={terminal.id} value={terminal.id}>
                      {tillName(terminal.name, locale)} · {terminal.publicId}
                      {terminal.deviceId ? ` · ${dt(locale, "auth.occupied")}` : ""}
                    </option>
                  ))}
              </select>
            </label>
            {error && <div className="error">{error}</div>}
            <button className="primary" type="button" disabled={busy} onClick={() => void bind()}>
              {dt(locale, "auth.bind")}
            </button>
          </div>
        )}
        <button className="ghost" type="button" onClick={() => void api.unbindAccount().then(() => onActivated())}>
          {dt(locale, "user.unbind")}
        </button>
      </div>
    </div>
  );
}

export function PinScreen({
  locale,
  onLocale,
  users,
  mode,
  onUnlocked,
  onUnbind,
}: {
  locale: Locale;
  onLocale: (locale: Locale) => void;
  users: UserRecord[];
  mode: "unlock" | "set";
  onUnlocked: () => Promise<void>;
  onUnbind: () => Promise<void>;
}) {
  const api = window.marketpro;
  const pinRef = useRef<HTMLInputElement>(null);
  const [userId, setUserId] = useState(users[0]?.id ?? "");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pinRef.current?.focus();
  }, [mode]);

  // после выхода из аккаунта кассу заново подключает только владелец: одно случайное нажатие не должно её отключить
  const [unbinding, setUnbinding] = useState(false);

  const applyKey = (key: string) => {
    setError(null);
    if (key === "C") {
      setPin("");
      setConfirm("");
      return;
    }
    if (key === "⌫") {
      if (mode === "set" && confirm) setConfirm((v) => v.slice(0, -1));
      else setPin((v) => v.slice(0, -1));
      return;
    }
    if (mode === "set" && pin.length >= 4 && document.activeElement?.id === "pin-confirm") {
      setConfirm((v) => (v + key).slice(0, 8));
      return;
    }
    if (mode === "set" && pin.length >= 4) {
      setConfirm((v) => (v + key).slice(0, 8));
      return;
    }
    setPin((v) => (v + key).slice(0, 8));
  };

  const submit = async () => {
    setError(null);
    try {
      if (mode === "set") {
        if (!/^\d{4,8}$/.test(pin)) {
          setError(dt(locale, "pin.needDigits"));
          return;
        }
        if (pin !== confirm) {
          setError(dt(locale, "pin.mismatch"));
          return;
        }
        await api.setPin(pin);
      } else {
        await api.unlockPin(pin, userId || undefined);
      }
      setPin("");
      setConfirm("");
      await onUnlocked();
    } catch {
      setError(dt(locale, "pin.invalid"));
      setPin("");
    }
  };

  return (
    <div className="auth-screen" data-focus-lock="true">
      <div className="auth-card">
        <div className="auth-head">
          <div>
            <h1>{mode === "set" ? dt(locale, "pin.setTitle") : dt(locale, "pin.title")}</h1>
            <p className="muted">{mode === "set" ? dt(locale, "pin.setSubtitle") : dt(locale, "pin.subtitle")}</p>
          </div>
          <div className="prefs"><HelpButton locale={locale} onClosed={() => pinRef.current?.focus()} /><ThemeToggle locale={locale} /><LanguageToggle locale={locale} onChange={onLocale} /></div>
        </div>
        {mode === "unlock" && (
          <label>
            {dt(locale, "user.role")}
            <select id="pin-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {locale === "hy" ? user.nameHy : user.nameRu}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {dt(locale, "user.pin")}
          <input
            id="pin-input"
            ref={pinRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </label>
        {mode === "set" && (
          <label>
            {dt(locale, "pin.confirm")}
            <input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value.replace(/\D/g, "").slice(0, 8))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
          </label>
        )}
        <div className="pin-pad">
          {PIN_KEYS.map((key) => (
            <button key={key} type="button" onClick={() => applyKey(key)}>
              {key}
            </button>
          ))}
        </div>
        {error && <div className="error">{error}</div>}
        {mode === "unlock" && error && <p className="muted">{dt(locale, "pin.forgot")}</p>}
        <button className="primary" type="button" onClick={() => void submit()}>
          {dt(locale, "user.login")}
        </button>
        <button
          className={unbinding ? "danger" : "ghost"}
          type="button"
          onBlur={() => setUnbinding(false)}
          onClick={() => (unbinding ? void onUnbind() : setUnbinding(true))}
        >
          {dt(locale, unbinding ? "user.unbindSure" : "user.unbind")}
        </button>
      </div>
    </div>
  );
}
