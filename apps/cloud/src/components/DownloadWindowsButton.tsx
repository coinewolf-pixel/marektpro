"use client";

import { useLocale } from "@/components/LocaleProvider";

export const WINDOWS_DOWNLOAD_HREF = "/api/download/windows";

export function DownloadWindowsButton({ className = "btn btn-primary" }: { className?: string }) {
  const { t } = useLocale();
  return (
    <a className={className} href={WINDOWS_DOWNLOAD_HREF}>
      {t("download.cta")}
    </a>
  );
}
