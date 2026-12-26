"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { LanguageSwitcher, useLocale } from "./LocaleProvider";
import { TelegramButton, TelegramIcon } from "./TelegramButton";
import { telegramUrl } from "@/lib/legal-config";
import type { CloudI18nKey } from "@/lib/i18n";

const LINKS: Array<{ href: string; key: CloudI18nKey; perm?: "pos" | "stock" | "shift_admin" | "staff" | "billing"; owner?: boolean }> = [
  { href: "/app", key: "app.dashboard" },
  { href: "/app/pos", key: "app.pos", perm: "pos" },
  { href: "/app/products", key: "app.products", perm: "stock" },
  { href: "/app/stock", key: "app.stock", perm: "stock" },
  { href: "/app/receipts", key: "app.receipts" },
  { href: "/app/shifts", key: "app.shifts" },
  { href: "/app/staff", key: "app.staff", perm: "staff" },
  { href: "/app/settings", key: "app.settings", perm: "shift_admin" },
  { href: "/app/billing", key: "app.billing", perm: "billing" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<Role | null>(null);
  const [name, setName] = useState("");

  useEffect(() => {
    void fetch("/api/auth/me").then(async (res) => {
      if (!res.ok) {
        router.replace("/login");
        return;
      }
      const data = (await res.json()) as { user: { role: Role; name: string } };
      setRole(data.user.role);
      setName(data.user.name);
    });
  }, [router]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand" style={{ marginBottom: 18 }}>
          <span className="brand-mark">MP</span>
          MarketPro
        </div>
        {LINKS.filter((link) => {
          if (!role) return false;
          if (link.owner && role !== "owner") return false;
          if (link.perm && !hasPermission(role, link.perm as "pos" | "stock" | "shift_admin" | "staff" | "billing")) return false;
          return true;
        }).map((link) => (
          <Link key={link.href} href={link.href} className={pathname === link.href ? "active" : ""}>
            {t(link.key)}
          </Link>
        ))}
        <a className="sidebar-support" href={telegramUrl()} target="_blank" rel="noopener noreferrer">
          <TelegramIcon size={16} />
          {t("app.support")}
        </a>
      </aside>
      <div className="app-frame">
        <div className="app-top wrap" style={{ width: "auto", padding: "0 22px" }}>
          <div>{name}</div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <LanguageSwitcher />
            <button className="btn btn-ghost" type="button" onClick={() => void logout()}>
              {t("auth.logout")}
            </button>
          </div>
        </div>
        <div className="app-main">{children}</div>
        <footer className="app-footer">
          <span>{t("app.support")}</span>
          <TelegramButton label={t("contacts.writeTelegram")} className="btn btn-telegram btn-telegram-compact" />
        </footer>
      </div>
    </div>
  );
}
