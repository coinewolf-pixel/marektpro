"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { Icon, type IconName } from "./Icon";
import { useLocale } from "./LocaleProvider";
import { ShellFrame } from "./ShellFrame";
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

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<Role | null>(null);
  const [name, setName] = useState("");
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

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  const links = LINKS.filter((link) => role && (!link.perm || hasPermission(role, link.perm))).map(({ href, key, icon }) => ({
    href,
    icon,
    label: t(key),
  }));

  return (
    <ShellFrame
      links={links}
      brand="MarketPro"
      user={name}
      onLogout={() => void logout()}
      foot={
        <a href={telegramUrl()} target="_blank" rel="noopener noreferrer">
          <Icon name="support" />
          <span>{t("app.support")}</span>
        </a>
      }
    >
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
    </ShellFrame>
  );
}
