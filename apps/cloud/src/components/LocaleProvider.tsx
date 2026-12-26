"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ct, type CloudI18nKey, type Locale } from "@/lib/i18n";

const LocaleContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: CloudI18nKey) => string;
}>({
  locale: "hy",
  setLocale: () => undefined,
  t: (key) => ct("hy", key),
});

export function LocaleProvider({ initial, children }: { initial: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initial);

  useEffect(() => {
    const stored = window.localStorage.getItem("mp_locale");
    if (stored === "hy" || stored === "ru") {
      setLocaleState(stored);
      document.documentElement.lang = stored;
    }
  }, []);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    window.localStorage.setItem("mp_locale", next);
    document.cookie = `mp_locale=${next}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = next;
    void fetch("/api/locale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale: next }),
    });
  };

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      t: (key: CloudI18nKey) => ct(locale, key),
    }),
    [locale]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useLocale();
  return (
    <div className="lang" role="group" aria-label="language">
      <button className={locale === "hy" ? "active" : ""} onClick={() => setLocale("hy")} type="button">
        {t("lang.hy")}
      </button>
      <button className={locale === "ru" ? "active" : ""} onClick={() => setLocale("ru")} type="button">
        {t("lang.ru")}
      </button>
    </div>
  );
}
