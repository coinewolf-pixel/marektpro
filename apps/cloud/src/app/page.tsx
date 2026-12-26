"use client";

import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import { useLocale } from "@/components/LocaleProvider";

export default function LandingPage() {
  const { t } = useLocale();
  return (
    <>
      <PublicHeader />
      <main className="wrap">
        <section className="hero">
          <div>
            <div className="kicker">{t("hero.kicker")}</div>
            <h1>{t("hero.title")}</h1>
            <p className="lead">{t("hero.subtitle")}</p>
            <div className="hero-actions">
              <Link className="btn btn-primary" href="/register">
                {t("hero.ctaTrial")}
              </Link>
              <Link className="btn btn-ghost" href="/download">
                {t("hero.ctaDownload")}
              </Link>
            </div>
          </div>
          <div className="pos-mock">
            <div className="muted" style={{ color: "#c9d7e4", marginBottom: 8 }}>
              {t("hero.live")}
            </div>
            <div className="screen">
              <div className="pos-row">
                <span>{t("hero.scan")}</span>
                <span>4850001000013</span>
              </div>
              <div className="pos-row">
                <span>{t("hero.item1")}</span>
                <span>890 ֏</span>
              </div>
              <div className="pos-row">
                <span>{t("hero.item2")}</span>
                <span>250 ֏</span>
              </div>
              <div className="pos-row">
                <span>{t("hero.item3")}</span>
                <span>850 ֏</span>
              </div>
              <div className="pos-row">
                <strong>{t("hero.total")}</strong>
                <strong>1 990 ֏</strong>
              </div>
              <div style={{ marginTop: 12 }}>{t("hero.pay")}</div>
            </div>
          </div>
        </section>

        <section className="trust">
          <div>{t("trust.offline")}</div>
          <div>{t("trust.sync")}</div>
          <div>{t("trust.hw")}</div>
          <div>{t("trust.law")}</div>
        </section>

        <section className="section" id="law">
          <h2>{t("law.title")}</h2>
          <p className="lead">{t("law.subtitle")}</p>
          <div className="grid-3" style={{ marginTop: 20 }}>
            <article className="card">
              <h3>{t("law.itemized")}</h3>
              <p>{t("law.itemizedDesc")}</p>
            </article>
            <article className="card">
              <h3>{t("law.codes")}</h3>
              <p>{t("law.codesDesc")}</p>
            </article>
            <article className="card">
              <h3>{t("law.returns")}</h3>
              <p>{t("law.returnsDesc")}</p>
            </article>
          </div>
        </section>

        <section className="section" id="hardware">
          <h2>{t("hw.title")}</h2>
          <div className="grid-3">
            <article className="card">{t("hw.scanner")}</article>
            <article className="card">{t("hw.scales")}</article>
            <article className="card">{t("hw.printer")}</article>
            <article className="card">{t("hw.hdm")}</article>
            <article className="card">{t("hw.pos")}</article>
          </div>
        </section>

        <section className="section" id="pricing">
          <h2>{t("pricing.title")}</h2>
          <p className="lead">{t("pricing.subtitle")}</p>
          <div className="grid-3" style={{ marginTop: 20 }}>
            <article className="price">
              <div>{t("pricing.start")}</div>
              <strong>{t("pricing.startPrice")}</strong>
              <p>{t("pricing.startDesc")}</p>
              <Link className="btn btn-primary" href="/register">
                {t("pricing.cta")}
              </Link>
            </article>
            <article className="price">
              <div>{t("pricing.pro")}</div>
              <strong>{t("pricing.proPrice")}</strong>
              <p>{t("pricing.proDesc")}</p>
              <Link className="btn btn-navy" href="/register">
                {t("pricing.cta")}
              </Link>
            </article>
            <article className="price">
              <div>{t("pricing.network")}</div>
              <strong>{t("pricing.networkPrice")}</strong>
              <p>{t("pricing.networkDesc")}</p>
              <Link className="btn btn-ghost" href="/register">
                {t("pricing.cta")}
              </Link>
            </article>
          </div>
        </section>

        <section className="section" id="faq">
          <h2>{t("faq.title")}</h2>
          <div className="grid-2">
            <details className="faq" open>
              <summary>{t("faq.q1")}</summary>
              <p>{t("faq.a1")}</p>
            </details>
            <details className="faq">
              <summary>{t("faq.q2")}</summary>
              <p>{t("faq.a2")}</p>
            </details>
            <details className="faq">
              <summary>{t("faq.q3")}</summary>
              <p>{t("faq.a3")}</p>
            </details>
            <details className="faq">
              <summary>{t("faq.q4")}</summary>
              <p>{t("faq.a4")}</p>
            </details>
          </div>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
