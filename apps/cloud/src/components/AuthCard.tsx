"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "./LocaleProvider";
import { ThemeToggle } from "./UiProvider";

/** Общая рамка входа, регистрации и восстановления пароля. */
export function AuthCard({ title, brand = "MarketPro", wide, children }: { title: string; brand?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="auth-shell">
      <div className={wide ? "auth-card wide" : "auth-card"}>
        <div className="auth-top">
          <Link href="/" className="brand">
            <span className="brand-mark">MP</span>
            {brand}
          </Link>
          <ThemeToggle />
          <LanguageSwitcher />
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
