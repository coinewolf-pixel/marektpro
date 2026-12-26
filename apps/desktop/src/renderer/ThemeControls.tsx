import { useSyncExternalStore } from "react";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";
import { getTheme, subscribeTheme, toggleTheme, type ThemeName } from "./theme";

export function useTheme(): ThemeName {
  return useSyncExternalStore(subscribeTheme, getTheme, () => "light");
}

export function LanguageToggle({ locale, onChange }: { locale: Locale; onChange: (locale: Locale) => void }) {
  return (
    <div className="lang" role="group" aria-label={`${dt(locale, "lang.hy")} / ${dt(locale, "lang.ru")}`}>
      <button
        className={locale === "hy" ? "active" : ""}
        type="button"
        aria-pressed={locale === "hy"}
        onClick={() => onChange("hy")}
      >
        {dt(locale, "lang.hy")}
      </button>
      <span className="lang-sep" aria-hidden="true">
        |
      </span>
      <button
        className={locale === "ru" ? "active" : ""}
        type="button"
        aria-pressed={locale === "ru"}
        onClick={() => onChange("ru")}
      >
        {dt(locale, "lang.ru")}
      </button>
    </div>
  );
}

function SunIcon() {
  return (
    <svg className="theme-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      <path
        d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.05 5.05l1.56 1.56M17.39 17.39l1.56 1.56M18.95 5.05l-1.56 1.56M6.61 17.39l-1.56 1.56"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg className="theme-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M15.2 3.2a8.8 8.8 0 1 0 5.6 14.7 7.2 7.2 0 0 1-5.6-14.7z"
        fill="currentColor"
      />
    </svg>
  );
}

export function ThemeToggle({ locale }: { locale: Locale }) {
  const theme = useTheme();
  const nextLabel = theme === "dark" ? dt(locale, "theme.light") : dt(locale, "theme.dark");
  return (
    <button
      className="ghost theme-toggle"
      type="button"
      onClick={() => toggleTheme()}
      aria-label={`${dt(locale, "theme.toggle")}: ${nextLabel}`}
      title={dt(locale, "theme.toggle")}
    >
      {theme === "dark" ? <MoonIcon /> : <SunIcon />}
      <span>{theme === "dark" ? dt(locale, "theme.dark") : dt(locale, "theme.light")}</span>
    </button>
  );
}
