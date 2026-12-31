"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { ProgramVersion, useProgram } from "@/components/ProgramWindow";

const WINDOWS_HREF = "/api/download/windows";
const ANDROID_HREF = "/api/desktop/updates/MarketPro-POS.apk";

/** Программа кассы для компьютера и для телефона. Кнопка Android появляется, когда сборка выложена. */
export function DownloadTill({ className = "btn btn-primary", hint }: { className?: string; hint?: string }) {
  const { t } = useLocale();
  const [android, setAndroid] = useState(false);
  const program = useProgram();
  useEffect(() => {
    void fetch("/api/desktop/updates/latest-android.json").then((res) => setAndroid(res.ok), () => undefined);
  }, []);
  // человек уже сидит в программе: вместо «Скачать» показываем, какая версия у него стоит
  if (program?.kind === "till") return <ProgramVersion program={program} />;
  return (
    <div className="download-till">
      {hint ? <p className="muted">{hint}</p> : null}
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
