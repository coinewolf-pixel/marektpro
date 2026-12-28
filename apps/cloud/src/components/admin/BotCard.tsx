"use client";

import { useState, type FormEvent } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { BotStatus } from "@/lib/telegram-bot";
import { useAdminApi, type PlatformSettings } from "./useAdminData";

/** Подключение бота по шагам: ключ от BotFather, затем Start в своём Telegram. Ключ после сохранения не показывается. */
export function BotCard({ bot, onChange }: { bot: BotStatus | null; onChange: (next: PlatformSettings) => void }) {
  const { t, locale } = useLocale();
  const api = useAdminApi();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function act(body: object | undefined, done = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onChange(await api<PlatformSettings>("/api/admin/settings", body));
      setNotice(done);
      setToken("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const option = (checked: boolean, label: string, patch: (on: boolean) => object) => (
    <label className="check">
      <input
        type="checkbox"
        disabled={busy}
        checked={checked}
        onChange={(e: { target: HTMLInputElement }) => void act({ action: "bot.update", ...patch(e.target.checked) })}
      />
      {label}
    </label>
  );

  return (
    <section className="card">
      <h2>{t("bot.title")}</h2>
      {bot ? (
        <>
          <div className="bot-head">
            <Icon name="telegram" size={26} />
            <div>
              <b>{bot.name}</b>
              <div className="muted small">@{bot.username}</div>
            </div>
            <ConfirmButton
              className="btn btn-ghost btn-sm"
              label={t("bot.disconnect")}
              sure={t("bot.disconnectSure")}
              disabled={busy}
              onConfirm={() => void act({ action: "bot.disconnect" })}
            >
              {t("bot.disconnect")}
            </ConfirmButton>
          </div>
          {bot.problem ? (
            <p className="banner warn">
              {bot.problem === "token"
                ? t("bot.problem.token")
                : bot.problem === "unreachable"
                  ? t("bot.problem.unreachable")
                  : `${t("bot.problem")}: ${bot.problem}`}
            </p>
          ) : null}
          {bot.linked ? (
            <>
              <p>
                {t("bot.linkedTo")} <b>{bot.ownerName}</b>
              </p>
              <div className="bot-options">
                {option(bot.support, t("bot.support"), (support) => ({ support }))}
                {option(bot.events.newStore, t("bot.onNewStore"), (newStore) => ({ events: { newStore } }))}
                {option(bot.events.invoice, t("bot.onInvoice"), (invoice) => ({ events: { invoice } }))}
              </div>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act({ action: "bot.test" }, t("bot.testSent"))}>
                {t("bot.testSend")}
              </button>
            </>
          ) : (
            <>
              <p className="banner">{t("bot.linkHint")}</p>
              <div className="form-foot">
                <a className="btn btn-telegram" href={bot.linkUrl} target="_blank" rel="noopener noreferrer">
                  <Icon name="telegram" /> {t("bot.link")}
                </a>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(undefined)}>
                  {t("bot.check")}
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void act({ action: "bot.connect", token, locale });
          }}
        >
          <p className="muted">{t("bot.hint")}</p>
          <ol className="steps">
            <li>{t("bot.step1")}</li>
            <li>{t("bot.step2")}</li>
          </ol>
          <div className="secret-row">
            <label className="field">
              {t("bot.token")}
              <input type="password" autoComplete="off" value={token} onChange={(e: { target: HTMLInputElement }) => setToken(e.target.value)} />
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy || !token.trim()}>
              {busy ? t("common.loading") : t("bot.connect")}
            </button>
          </div>
        </form>
      )}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="muted">{notice}</p> : null}
    </section>
  );
}
