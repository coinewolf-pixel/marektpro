"use client";

import { useEffect, useState } from "react";
import { ct, type CloudI18nKey, type Locale } from "@/lib/i18n";
import { nextRetry } from "@/lib/page-retry";
import { programOf } from "@/lib/program";

/**
 * Страница не открылась. При обновлении сайта это длится секунды, поэтому она пробует ещё раз сама,
 * и только если не помогло, просит человека. Стили и язык свои: общий каркас страницы мог не загрузиться.
 */
export function SiteRestart({ digest, server = Boolean(digest) }: { digest?: string; /** Не ответил сервер, а не ошиблась сама страница. */ server?: boolean }) {
  const [waiting, setWaiting] = useState(true);
  const [locale, setLocale] = useState<Locale>("hy");
  /** Открыто из программы кассы: ждать сайт не обязательно, продавать можно и без него. */
  const [till, setTill] = useState(false);
  const t = (key: CloudI18nKey) => ct(locale, key);

  useEffect(() => setTill(programOf(navigator.userAgent)?.kind === "till"), []);
  useEffect(() => {
    setLocale(/(?:^|; )mp_locale=ru/.test(document.cookie) ? "ru" : "hy");
    const delay = nextRetry(window.sessionStorage, window.location.pathname, server, Date.now());
    setWaiting(delay !== null);
    if (delay === null) return;
    const timer = window.setTimeout(() => window.location.reload(), delay);
    return () => window.clearTimeout(timer);
  }, [server]);

  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeContent: "center", justifyItems: "center", gap: 14, padding: 24, background: "#081122", color: "#eef4ff", fontFamily: "'Noto Sans', 'Noto Sans Armenian', 'Segoe UI', sans-serif", textAlign: "center" }}>
      <h1 style={{ margin: 0, fontSize: 26 }}>{t(waiting ? "restart.title" : "restart.failed")}</h1>
      <p style={{ margin: 0, maxWidth: 440, fontSize: 16, lineHeight: 1.5, color: "#9db0d3" }} role="status">
        {t(waiting ? "restart.text" : "restart.failedText")}
      </p>
      <button type="button" style={{ minHeight: 48, padding: "0 26px", border: 0, borderRadius: 12, background: "#2f7bff", color: "#fff", font: "inherit", fontWeight: 700, cursor: "pointer" }} onClick={() => window.location.reload()}>
        {t("restart.again")}
      </button>
      {till ? (
        <button type="button" style={{ minHeight: 48, padding: "0 26px", border: 0, borderRadius: 12, background: "#2fd98a", color: "#03210f", font: "inherit", fontWeight: 800, cursor: "pointer" }} onClick={() => window.close()}>
          {t("program.back")}
        </button>
      ) : null}
      {digest && !waiting ? <small style={{ color: "#7486a5" }}>№ {digest}</small> : null}
    </main>
  );
}
