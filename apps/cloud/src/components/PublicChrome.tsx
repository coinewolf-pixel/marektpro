"use client";

import Link from "next/link";
import { LanguageSwitcher, useLocale } from "./LocaleProvider";
import { PayWays } from "./PaymentLogos";
import { FloatingSupport, SupportButton } from "./SupportButton";
import { ThemeToggle, useUi } from "./UiProvider";
import { companyAddress, companyName, telHref, whatsappHref } from "@/lib/contacts";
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
          <a href="/#law">{t("nav.law")}</a>
          <a href="/#pricing">{t("nav.pricing")}</a>
          <a href="/#faq">{t("nav.faq")}</a>
          <a href="/#contacts">{t("nav.contacts")}</a>
          <Link href="/login">{t("nav.login")}</Link>
        </nav>
        <div className="header-tools">
          <ThemeToggle />
          <LanguageSwitcher />
          <Link className="btn btn-primary" href="/register">
            <span className="full-label">{t("nav.register")}</span>
            <span className="short-label">{t("nav.registerShort")}</span>
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const { t, locale } = useLocale();
  const { contacts } = useUi();
  return (
    <footer className="site-footer">
      <div className="wrap footer-grid">
        <div>
          <strong>MarketPro</strong>
          <div>{companyName(contacts, locale)}</div>
          <div>
            {t("contacts.tin")}: {contacts.tin}
          </div>
          <div>{companyAddress(contacts, locale)}</div>
          <div>
            <a href={`mailto:${contacts.email}`}>{contacts.email}</a>
            {contacts.phone ? (
              <>
                {" · "}
                <a href={telHref(contacts.phone)}>{contacts.phone}</a>
              </>
            ) : null}
          </div>
          {contacts.whatsapp ? (
            <div>
              <a href={whatsappHref(contacts.whatsapp)}>WhatsApp {contacts.whatsapp}</a>
            </div>
          ) : null}
          <div className="footer-telegram">
            <SupportButton label={t("contacts.writeTelegram")} />
          </div>
        </div>
        <div>
          <div>{t("footer.legal")}</div>
          <div>
            <Link href="/legal/about">{t("footer.about")}</Link>
          </div>
          <div>
            <Link href="/legal/payments">{t("footer.cardRules")}</Link>
          </div>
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
          <div>
            <Link href="/legal/delete-account">{t("footer.deleteAccount")}</Link>
          </div>
        </div>
        <div>
          <div>{t("footer.payments")}</div>
          <PayWays compact />
          <div className="footer-rights">
            © {new Date().getFullYear()} {LEGAL.domain}. {t("footer.rights")}
          </div>
        </div>
      </div>
      <FloatingSupport label={t("telegram.float")} />
    </footer>
  );
}
