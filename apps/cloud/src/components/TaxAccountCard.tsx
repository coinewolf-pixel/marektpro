"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useLocale } from "@/components/LocaleProvider";
import { formatDateTime } from "@/lib/format";
import type { TaxState } from "@/lib/tax-sync";
import { taxMessage } from "@/lib/tax-words";

/** Подключение e-Invoicing: пароль вводит владелец, обратно с сервера он не приходит. */
export function TaxAccountCard() {
  const { t, locale } = useLocale();
  const [state, setState] = useState<TaxState | null>(null);
  const [form, setForm] = useState({ tin: "", login: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/tax").catch(() => null);
    if (res?.ok) setState((await res.json()) as TaxState);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // по ссылке из кассы и приёмки страница сразу показывает эту карточку: она появляется позже остальных
  const card = useRef<HTMLDivElement | null>(null);
  const loaded = state !== null;
  useEffect(() => {
    if (loaded && window.location.hash === "#e-invoicing") card.current?.scrollIntoView({ block: "center" });
  }, [loaded]);
  // ждём загрузку или кассу, которую владелец сейчас включает
  const waiting = Boolean(state && (state.running || (!state.till && (!state.connected || state.blocked))));
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => void load(), 3000);
    return () => window.clearTimeout(timer);
  }, [state, waiting, load]);

  async function send(body: object) {
    setBusy(true);
    setError("");
    const res = await fetch("/api/tax", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as (TaxState & { messageHy?: string; messageRu?: string }) | null;
    setBusy(false);
    if (res?.ok && data) return setState(data);
    setError((locale === "hy" ? data?.messageHy : data?.messageRu) || t(res ? "common.error" : "error.network"));
  }

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    await send({ action: "connect", ...form });
    setForm((prev) => ({ ...prev, password: "" }));
  }

  if (!state) return null;
  const asking = !state.connected || state.blocked;
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: any) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <div className="card narrow" id="e-invoicing" ref={card}>
      <h2>e-Invoicing</h2>
      <p className="muted">{t("tax.about")}</p>
      {state.connected ? (
        <p>
          <span className={`tag ${state.blocked || state.error ? "warn" : "ok"}`}>{t("tax.connected")}</span> {t("sup.tin")} {state.tin} · {state.login}
          <br />
          <span className="muted small">
            {state.running ? t("tax.running").replace("{n}", String(state.loaded)) : state.syncedAt ? t("tax.updated").replace("{time}", formatDateTime(state.syncedAt)) : t("tax.never")}
          </span>
        </p>
      ) : null}
      {state.error ? <p className="error">{taxMessage(state.error, locale)}</p> : null}
      {state.blocked ? <p className="banner warn">{t("tax.blocked")}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {asking && !state.till && !error ? <p className="banner warn">{taxMessage("till:", locale)}</p> : null}
      {asking ? (
        <form onSubmit={(e: any) => void connect(e)} autoComplete="off">
          <label className="field">
            {t("sup.tin")}
            <input inputMode="numeric" required pattern="\d{8}" maxLength={8} autoComplete="off" {...field("tin")} />
          </label>
          <label className="field">
            {t("tax.login")}
            <input required maxLength={100} autoComplete="off" autoCapitalize="none" spellCheck={false} {...field("login")} />
          </label>
          <label className="field">
            {t("tax.password")}
            <input type="password" required maxLength={200} autoComplete="new-password" {...field("password")} />
          </label>
          <p className="muted small">{t("tax.where")}</p>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("tax.checking") : t("tax.connect")}
          </button>
        </form>
      ) : null}
      {state.connected ? (
        <div className="row tax-acts">
          {state.blocked ? null : (
            <button type="button" className="btn btn-ghost" disabled={busy || state.running} onClick={() => void send({ action: "sync" })}>
              {t("tax.refresh")}
            </button>
          )}
          <ConfirmButton label={t("tax.disconnect")} sure={t("tax.disconnectSure")} className="btn btn-ghost" disabled={busy} onConfirm={() => void send({ action: "disconnect" })}>
            {t("tax.disconnect")}
          </ConfirmButton>
        </div>
      ) : null}
      <p className="muted small tax-safe">{t("tax.safe")}</p>
    </div>
  );
}
