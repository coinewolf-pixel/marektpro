"use client";

import Link from "next/link";
import { LanguageSwitcher, useLocale } from "./LocaleProvider";
import { PaymentLogos } from "./PaymentLogos";
import { FloatingTelegram, TelegramButton } from "./TelegramButton";
import { LEGAL } from "@/lib/legal-config";

export function PublicHeader() {
  const { t } = useLocale();
  return (
    <header className="site-header">
      <div className="wrap bar">
        <Link href="/" className="brand">
          <span className="brand-mark">MP</span>
          MarketPro
        </Link>
        <nav className="nav">
          <a href="#law">{t("nav.law")}</a>
          <a href="#pricing">{t("nav.pricing")}</a>
          <a href="#faq">{t("nav.faq")}</a>
          <a href="#contacts">{t("nav.contacts")}</a>
          <Link href="/login">{t("nav.login")}</Link>
        </nav>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <LanguageSwitcher />
          <Link className="btn btn-primary" href="/register">
            {t("nav.register")}
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const { t, locale } = useLocale();
  const company = locale === "hy" ? LEGAL.companyNameHy : LEGAL.companyNameRu;
  const address = locale === "hy" ? LEGAL.addressHy : LEGAL.addressRu;
  return (
    <footer className="site-footer">
      <div className="wrap footer-grid">
        <div>
          <strong>MarketPro</strong>
          <div>{company}</div>
          <div>
            {t("contacts.tin")}: {LEGAL.tin}
          </div>
          <div>{address}</div>
          <div>
            <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> · <a href={`tel:${LEGAL.phone.replace(/\s/g, "")}`}>{LEGAL.phone}</a>
          </div>
          <div>
            <a href={`https://wa.me/${LEGAL.whatsapp.replace(/[^\d]/g, "")}`}>WhatsApp {LEGAL.whatsapp}</a>
          </div>
          <div className="footer-telegram">
            <TelegramButton label={t("contacts.writeTelegram")} />
          </div>
        </div>
        <div>
          <div>{t("footer.legal")}</div>
          <div>
            <Link href="/legal/offer">{t("footer.offer")}</Link>
          </div>
          <div>
            <Link href="/legal/privacy">{t("footer.privacy")}</Link>
          </div>
          <div>
            <Link href="/legal/personal-data">{t("footer.personalData")}</Link>
          </div>
          <div>
            <Link href="/legal/refund">{t("footer.refund")}</Link>
          </div>
          <div>
            <Link href="/legal/terms">{t("footer.terms")}</Link>
          </div>
        </div>
        <div>
          <div>{t("footer.payments")}</div>
          <PaymentLogos compact />
          <div style={{ marginTop: 12 }}>
            © {new Date().getFullYear()} {LEGAL.domain}. {t("footer.rights")}
          </div>
        </div>
      </div>
      <FloatingTelegram label={t("telegram.float")} />
    </footer>
  );
}
