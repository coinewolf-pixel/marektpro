import { useState } from "react";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";
import { Icon } from "./Icon";
import { applyTheme, savePref, savedTheme, type Theme } from "./prefs";

export function ThemeToggle({ locale }: { locale: Locale }) {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  const label = dt(locale, theme === "dark" ? "theme.toLight" : "theme.toDark");
  return (
    <button
      type="button"
      className="icon-btn"
      title={label}
      aria-label={label}
      onClick={() => {
        const next: Theme = theme === "dark" ? "light" : "dark";
        setTheme(next);
        applyTheme(next);
        savePref("mp_theme", next);
      }}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}
