"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { LanguageSwitcher, useLocale } from "./LocaleProvider";
import { ThemeToggle, useUi } from "./UiProvider";

export interface ShellLink {
  href: string;
  label: string;
  icon: IconName;
}

/** Разделы, которые на телефоне всегда под рукой; остальные в «Ещё». */
const MOBILE_TABS = 4;

/** Общий каркас кабинета магазина и панели владельца платформы: меню сбоку, на телефоне снизу. */
export function ShellFrame({ links, brand, user, back, top, foot, onLogout, children }: {
  links: ShellLink[];
  brand: string;
  user: ReactNode;
  /** Выход к списку, из которого сюда пришли. */
  back?: { href: string; label: string };
  /** Над разделами: выход в кассу, когда кабинет открыт из программы. */
  top?: ReactNode;
  foot?: ReactNode;
  onLogout: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const { menuMini, toggleMenu } = useUi();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);

  // самый длинный подходящий адрес: на странице магазина подсвечен раздел «Магазины», а не «Обзор»
  const active = links
    .filter((link) => pathname === link.href || pathname.startsWith(`${link.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const fits = links.length <= MOBILE_TABS + 1 && !foot && !back;
  const all = back ? [{ ...back, icon: "stock" as const }, ...links] : links;
  const tabs = fits ? all : all.slice(0, MOBILE_TABS);
  const rest = fits ? [] : all.slice(MOBILE_TABS);
  const item = (link: ShellLink) => (
    <Link key={link.href} href={link.href} className={active === link.href ? "active" : ""} aria-current={active === link.href ? "page" : undefined} title={link.label}>
      <Icon name={link.icon} />
      <span>{link.label}</span>
    </Link>
  );

  // раздел один (кассир): меню сбоку ни к чему, экран целиком отдан кассе
  const solo = links.length === 1 && !back;

  return (
    <div className={`app-shell ${solo ? "solo" : menuMini ? "mini" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">MP</span>
          <span>{brand}</span>
        </div>
        {back ? (
          <Link href={back.href} className="back-link" title={back.label}>
            <Icon name="stock" />
            <span>{back.label}</span>
          </Link>
        ) : null}
        {top}
        <nav>{links.map(item)}</nav>
        {foot ? <div className="sidebar-foot">{foot}</div> : null}
      </aside>
      <div className="app-frame">
        <header className="app-top">
          {solo ? null : (
            <button
              type="button"
              className="icon-btn menu-btn"
              aria-expanded={!menuMini}
              aria-label={t(menuMini ? "menu.expand" : "menu.collapse")}
              title={t(menuMini ? "menu.expand" : "menu.collapse")}
              onClick={toggleMenu}
            >
              <Icon name="menu" />
            </button>
          )}
          <div className={solo ? "brand" : "brand only-mobile"}>
            <span className="brand-mark">MP</span>
          </div>
          {top ? <div className="only-mobile">{top}</div> : null}
          <div className="app-user">{user}</div>
          {solo && foot ? <div className="top-foot">{foot}</div> : null}
          <ThemeToggle />
          <LanguageSwitcher />
          <button className="icon-btn" type="button" aria-label={t("auth.logout")} title={t("auth.logout")} onClick={onLogout}>
            <Icon name="logout" />
          </button>
        </header>
        <main className="app-main">{children}</main>
      </div>
      {menuOpen ? (
        <div className="sheet-back" onClick={() => setMenuOpen(false)}>
          <nav className="sheet-menu">
            {rest.map(item)}
            {foot}
          </nav>
        </div>
      ) : null}
      <nav className="tabbar">
        {tabs.map(item)}
        {fits ? null : (
          <button
            type="button"
            className={menuOpen || rest.some((l) => l.href === active) ? "active" : ""}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name="more" />
            <span>{t("app.more")}</span>
          </button>
        )}
      </nav>
    </div>
  );
}
