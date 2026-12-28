"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ShellFrame } from "@/components/ShellFrame";
import { useLocale } from "@/components/LocaleProvider";

export function AdminShell({ email, children }: { email: string; children: ReactNode }) {
  const { t } = useLocale();
  const router = useRouter();
  return (
    <ShellFrame
      brand="Admin"
      user={email}
      onLogout={() => void fetch("/api/admin/logout", { method: "POST" }).then(() => router.push("/admin/login"))}
      links={[
        { href: "/admin", label: t("admin.overview"), icon: "dashboard" },
        { href: "/admin/stores", label: t("admin.stores"), icon: "stock" },
        { href: "/admin/payments", label: t("admin.payments"), icon: "cash" },
        { href: "/admin/mail", label: t("admin.mail"), icon: "mail" },
        { href: "/admin/problems", label: t("app.problems"), icon: "alert" },
        { href: "/admin/catalog", label: t("admin.base"), icon: "products" },
        { href: "/admin/plans", label: t("admin.plans"), icon: "billing" },
        { href: "/admin/settings", label: t("admin.settings"), icon: "settings" },
      ]}
    >
      {children}
    </ShellFrame>
  );
}
