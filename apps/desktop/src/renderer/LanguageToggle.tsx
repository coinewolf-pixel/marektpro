import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";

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
