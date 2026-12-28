"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { Icon, type IconName } from "./Icon";
import { LanguageSwitcher, useLocale } from "./LocaleProvider";
import { telegramUrl } from "@/lib/legal-config";
import type { CloudI18nKey } from "@/lib/i18n";

type NavLink = { href: string; key: CloudI18nKey; icon: IconName; perm?: "pos" | "stock" | "shift_admin" | "staff" | "billing" };

const LINKS: NavLink[] = [
  { href: "/app", key: "app.dashboard", icon: "dashboard" },
  { href: "/app/pos", key: "app.pos", icon: "pos", perm: "pos" },
  { href: "/app/products", key: "app.products", icon: "products", perm: "stock" },
  { href: "/app/stock", key: "app.stock", icon: "stock", perm: "stock" },
  { href: "/app/receipts", key: "app.receipts", icon: "receipts" },
  { href: "/app/shifts", key: "app.shifts", icon: "shifts" },
  { href: "/app/staff", key: "app.staff", icon: "staff", perm: "staff" },
  { href: "/app/settings", key: "app.settings", icon: "settings", perm: "shift_admin" },
  { href: "/app/billing", key: "app.billing", icon: "billing", perm: "billing" },
];

/** Разделы, которые на телефоне всегда под рукой; остальные в «Ещё». */
const MOBILE_TABS = 4;

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<Role | null>(null);
  const [name, setName] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [suspended, setSuspended] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/me").then(async (res) => {
      if (!res.ok) {
        router.replace("/login");
        return;
      }
      const data = (await res.json()) as { user: { role: Role; name: string }; suspended?: boolean };
      setSuspended(Boolean(data.suspended));
      setRole(data.user.role);
      setName(data.user.name);
    });
  }, [router]);

  useEffect(() => setMenuOpen(false), [pathname]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  const links = LINKS.filter((link) => role && (!link.perm || hasPermission(role, link.perm)));
  const tabs = links.slice(0, MOBILE_TABS);
  const rest = links.slice(MOBILE_TABS);
  const item = (link: NavLink) => (
    <Link
      key={link.href}
      href={link.href}
      className={pathname === link.href ? "active" : ""}
      aria-current={pathname === link.href ? "page" : undefined}
    >
      <Icon name={link.icon} />
      <span>{t(link.key)}</span>
    </Link>
  );
  const support = (
    <a href={telegramUrl()} target="_blank" rel="noopener noreferrer">
      <Icon name="support" />
      <span>{t("app.support")}</span>
    </a>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">MP</span>
          <span>MarketPro</span>
        </div>
        <nav>{links.map(item)}</nav>
        <div className="sidebar-foot">{support}</div>
      </aside>
      <div className="app-frame">
        <header className="app-top">
          <div className="brand only-mobile">
            <span className="brand-mark">MP</span>
          </div>
          <div className="app-user">{name}</div>
          <LanguageSwitcher />
          <button className="icon-btn" type="button" aria-label={t("auth.logout")} title={t("auth.logout")} onClick={() => void logout()}>
            <Icon name="logout" />
          </button>
        </header>
        <main className="app-main">
          {suspended && pathname !== "/app/billing" ? (
            <div className="card empty">
              <Icon name="alert" size={34} />
              <h2>{t("app.suspended")}</h2>
              <p>{t("app.suspendedText")}</p>
              {role === "owner" ? (
                <Link className="btn btn-primary" href="/app/billing">
                  {t("app.billing")}
                </Link>
              ) : null}
              <a className="btn btn-ghost" href={telegramUrl()} target="_blank" rel="noopener noreferrer">
                {t("app.support")}
              </a>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
      {menuOpen ? (
        <div className="sheet-back" onClick={() => setMenuOpen(false)}>
          <nav className="sheet-menu">
            {rest.map(item)}
            {support}
          </nav>
        </div>
      ) : null}
      <nav className="tabbar">
        {tabs.map(item)}
        <button
          type="button"
          className={menuOpen || rest.some((l) => l.href === pathname) ? "active" : ""}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="more" />
          <span>{t("app.more")}</span>
        </button>
      </nav>
    </div>
  );
}
