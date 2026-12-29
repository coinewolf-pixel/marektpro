"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_CONTACTS, type SiteContacts } from "@/lib/contacts";
import type { Theme } from "@/lib/ui-prefs";
import { Icon } from "./Icon";
import { useLocale } from "./LocaleProvider";

interface Ui {
  theme: Theme;
  toggleTheme: () => void;
  menuMini: boolean;
  toggleMenu: () => void;
  /** Контакты из админки: на сервере прочитаны один раз и доступны любой кнопке «Поддержка». */
  contacts: SiteContacts;
  /** Подключена ли оплата на сайте. Пока нет, логотипов платёжных систем нигде нет: это было бы обещание, которого мы не выполняем. */
  payOnline: boolean;
}

const UiContext = createContext<Ui>({
  theme: "dark",
  toggleTheme: () => undefined,
  menuMini: false,
  toggleMenu: () => undefined,
  contacts: DEFAULT_CONTACTS,
  payOnline: false,
});

/** Выбор живёт в cookie: сервер сразу отдаёт страницу в нужных цветах, без вспышки при загрузке. */
function remember(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export function UiProvider({ theme: initialTheme, menuMini: initialMini, contacts, payOnline, children }: {
  theme: Theme;
  menuMini: boolean;
  contacts: SiteContacts;
  payOnline: boolean;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [menuMini, setMenuMini] = useState(initialMini);
  const value = useMemo<Ui>(
    () => ({
      theme,
      toggleTheme: () => {
        const next: Theme = theme === "dark" ? "light" : "dark";
        setTheme(next);
        document.documentElement.dataset.theme = next;
        remember("mp_theme", next);
      },
      menuMini,
      toggleMenu: () => {
        setMenuMini(!menuMini);
        remember("mp_menu", menuMini ? "full" : "mini");
      },
      contacts,
      payOnline,
    }),
    [theme, menuMini, contacts, payOnline]
  );
  return <UiContext.Provider value={value}>{children}</UiContext.Provider>;
}

export function useUi(): Ui {
  return useContext(UiContext);
}

export function ThemeToggle() {
  const { theme, toggleTheme } = useUi();
  const { t } = useLocale();
  const label = t(theme === "dark" ? "theme.toLight" : "theme.toDark");
  return (
    <button type="button" className="icon-btn" title={label} aria-label={label} onClick={toggleTheme}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}
