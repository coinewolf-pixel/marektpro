"use client";

import { PublicFooter, PublicHeader } from "./PublicChrome";
import { useLocale } from "./LocaleProvider";
import { useUi } from "./UiProvider";
import { formatDate } from "@/lib/format";
import { deleteAccountCopy, offerCopy, personalDataCopy, privacyCopy, refundCopy, termsCopy, type LegalPlan } from "@/lib/legal-copy";
import type { YearOffer } from "@/lib/offer";

export type LegalKind = "offer" | "privacy" | "terms" | "personal-data" | "refund" | "delete-account";

export function LegalPage({ kind, plans, offer, updatedAt }: { kind: LegalKind; plans: LegalPlan[]; offer: YearOffer; updatedAt: string }) {
  const { locale, t } = useLocale();
  const { contacts } = useUi();
  const context = { contacts, plans, offer };
  const copy =
    kind === "offer"
      ? offerCopy(locale, context)
      : kind === "privacy"
        ? privacyCopy(locale, context)
        : kind === "personal-data"
          ? personalDataCopy(locale, context)
          : kind === "refund"
            ? refundCopy(locale, context)
            : kind === "delete-account"
              ? deleteAccountCopy(locale, context)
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
          // сумма не должна разрываться между строками: «4» и «900»
          <p key={paragraph}>{paragraph.replace(/(\d) (?=\d{3}(?!\d))/g, "$1\u00a0")}</p>
        ))}
      </main>
      <PublicFooter />
    </>
  );
}
