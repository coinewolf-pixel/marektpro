"use client";

import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import { useLocale } from "@/components/LocaleProvider";

export default function DownloadPage() {
  const { t } = useLocale();
  return (
    <>
      <PublicHeader />
      <main className="wrap legal">
        <h1>{t("download.title")}</h1>
        <p>{t("download.loginRequired")}</p>
        <p className="hero-actions">
          <Link className="btn btn-primary" href="/login">
            {t("nav.login")}
          </Link>
          <Link className="btn btn-ghost" href="/register">
            {t("nav.register")}
          </Link>
        </p>
      </main>
      <PublicFooter />
    </>
  );
}
