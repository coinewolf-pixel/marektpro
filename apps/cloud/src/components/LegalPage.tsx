"use client";

import { PublicFooter, PublicHeader } from "./PublicChrome";
import { useLocale } from "./LocaleProvider";
import { useUi } from "./UiProvider";
import { formatDate } from "@/lib/format";
import { aboutCopy, deleteAccountCopy, offerCopy, paymentsCopy, personalDataCopy, privacyCopy, refundCopy, termsCopy, type LegalPlan } from "@/lib/legal-copy";
import type { YearOffer } from "@/lib/offer";

const COPY = {
  about: aboutCopy,
  offer: offerCopy,
  payments: paymentsCopy,
  privacy: privacyCopy,
  "personal-data": personalDataCopy,
  refund: refundCopy,
  terms: termsCopy,
  "delete-account": deleteAccountCopy,
};
export type LegalKind = keyof typeof COPY;

export function LegalPage({ kind, plans, offer, updatedAt }: { kind: LegalKind; plans: LegalPlan[]; offer: YearOffer; updatedAt: string }) {
  const { locale, t } = useLocale();
  const { contacts } = useUi();
  const copy = COPY[kind](locale, { contacts, plans, offer });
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
