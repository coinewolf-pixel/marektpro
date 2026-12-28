"use client";

import { PublicFooter, PublicHeader } from "./PublicChrome";
import { useLocale } from "./LocaleProvider";
import { useUi } from "./UiProvider";
import { formatDate } from "@/lib/format";
import { offerCopy, personalDataCopy, privacyCopy, refundCopy, termsCopy, type LegalPlan } from "@/lib/legal-copy";

export type LegalKind = "offer" | "privacy" | "terms" | "personal-data" | "refund";

export function LegalPage({ kind, plans, updatedAt }: { kind: LegalKind; plans: LegalPlan[]; updatedAt: string }) {
  const { locale, t } = useLocale();
  const { contacts } = useUi();
  const context = { contacts, plans };
  const copy =
    kind === "offer"
      ? offerCopy(locale, context)
      : kind === "privacy"
        ? privacyCopy(locale, context)
        : kind === "personal-data"
          ? personalDataCopy(locale, context)
          : kind === "refund"
            ? refundCopy(locale, context)
            : termsCopy(locale, context);
  return (
    <>
      <PublicHeader />
      <main className="wrap legal">
        <h1>{copy.title}</h1>
        <p className="muted">
          {t("legal.updated")}: {formatDate(updatedAt)}
        </p>
        {copy.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </main>
      <PublicFooter />
    </>
  );
}
