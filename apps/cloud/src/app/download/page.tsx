"use client";

import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import { useLocale } from "@/components/LocaleProvider";

export default function DownloadPage() {
  const { t } = useLocale();
  return (
    <>
      <PublicHeader />
      <main className="wrap legal">
        <h1>{t("download.title")}</h1>
        <p>{t("download.body")}</p>
        <p>
          <a className="btn btn-primary" href="https://github.com/coinewolf-pixel/marektpro/releases">
            {t("nav.download")}
          </a>
        </p>
      </main>
      <PublicFooter />
    </>
  );
}
