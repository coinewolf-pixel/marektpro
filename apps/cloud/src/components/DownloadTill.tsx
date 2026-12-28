"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";

const WINDOWS_HREF = "/api/download/windows";
const ANDROID_HREF = "/api/desktop/updates/MarketPro-POS.apk";

/** Программа кассы для компьютера и для телефона. Кнопка Android появляется, когда сборка выложена. */
export function DownloadTill({ className = "btn btn-primary" }: { className?: string }) {
  const { t } = useLocale();
  const [android, setAndroid] = useState(false);
  useEffect(() => {
    void fetch("/api/desktop/updates/latest-android.json").then((res) => setAndroid(res.ok), () => undefined);
  }, []);
  return (
    <div className="download-till">
      <a className={className} href={WINDOWS_HREF}>
        {t("download.cta")}
      </a>
      {android ? (
        <a className={className} href={ANDROID_HREF}>
          {t("download.android")}
        </a>
      ) : null}
    </div>
  );
}
