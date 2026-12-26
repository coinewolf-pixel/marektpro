"use client";

import { PublicFooter, PublicHeader } from "./PublicChrome";
import { useLocale } from "./LocaleProvider";
import { offerCopy, privacyCopy, termsCopy } from "@/lib/legal-copy";

export function LegalPage({ kind }: { kind: "offer" | "privacy" | "terms" }) {
  const { locale, t } = useLocale();
  const copy = kind === "offer" ? offerCopy(locale) : kind === "privacy" ? privacyCopy(locale) : termsCopy(locale);
  return (
    <>
      <PublicHeader />
      <main className="wrap legal">
        <h1>{copy.title}</h1>
        <p className="muted">
          {t("legal.updated")}: 26.12.2026
        </p>
        {copy.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </main>
      <PublicFooter />
    </>
  );
}
