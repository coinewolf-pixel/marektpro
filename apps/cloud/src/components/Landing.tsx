"use client";

import Link from "next/link";
import { formatAmdAmount } from "@marketpro/shared";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";
import { useLocale } from "@/components/LocaleProvider";
import { useUi } from "@/components/UiProvider";
import { formatDay } from "@/lib/format";
import type { NewYearSeason } from "@/lib/new-year";
import type { YearOffer } from "@/lib/offer";
import { companyAddress, companyName, telHref, whatsappHref } from "@/lib/contacts";
import { PayWays } from "@/components/PaymentLogos";
import { NewYearHero } from "@/components/NewYearHero";
import { PlanCards, type PublicPlan } from "@/components/PlanCards";
import { PromoBand } from "@/components/PromoBand";
import { SupportButton } from "@/components/SupportButton";

function ContactsBlock() {
  const { t, locale } = useLocale();
  const { contacts } = useUi();
  return (
    <div className="grid-2">
      <article className="card">
        <dl className="facts">
          <dt>{t("contacts.company")}</dt>
          <dd>{companyName(contacts, locale)}</dd>
          <dt>{t("contacts.tin")}</dt>
          <dd>{contacts.tin}</dd>
          <dt>{t("contacts.address")}</dt>
          <dd>{companyAddress(contacts, locale)}</dd>
          {contacts.phone ? (
            <>
              <dt>{t("contacts.phone")}</dt>
              <dd>
                <a href={telHref(contacts.phone)}>{contacts.phone}</a>
              </dd>
            </>
          ) : null}
          {contacts.whatsapp ? (
            <>
              <dt>{t("contacts.whatsapp")}</dt>
              <dd>
                <a href={whatsappHref(contacts.whatsapp)}>{contacts.whatsapp}</a>
              </dd>
            </>
          ) : null}
          <dt>{t("contacts.email")}</dt>
          <dd>
            {[...new Set([contacts.supportEmail, contacts.email].filter(Boolean))].map((email) => (
              <div key={email}>
                <a href={`mailto:${email}`}>{email}</a>
              </div>
            ))}
          </dd>
        </dl>
        <SupportButton label={t("contacts.writeTelegram")} />
      </article>
      <article className="card">
        <h3>{t("footer.payments")}</h3>
        <PayWays />
      </article>
    </div>
  );
}

/** Сроки обязательного построчного чека: решение правительства от 24.12.2026. */
const LAW_DATES = [
  ["2027-01-01", "law.when1"],
  ["2027-02-01", "law.when2"],
  ["2027-04-01", "law.when3"],
  ["2027-07-01", "law.when4"],
] as const;
const LAW_SOURCE = "https://iravaban.net/584046.html";

export function Landing({ plans, offer, season, goods }: { plans: PublicPlan[]; offer: YearOffer; season: NewYearSeason | null; /** Сколько товаров узнаётся по штрихкоду. */ goods: number }) {
  const { t, locale } = useLocale();
  const intro = (
    <>
      <h1>{t("hero.title")}</h1>
      <p className="lead">{t("hero.subtitle")}</p>
      <div className="hero-actions">
        <Link className="btn btn-primary" href="/register">
          {t("hero.ctaTrial")}
        </Link>
        <Link className="btn btn-ghost" href="/login">
          {t("nav.login")}
        </Link>
      </div>
    </>
  );
  return (
    <>
      <PublicHeader />
      <main>
        {season ? (
          <NewYearHero season={season}>{intro}</NewYearHero>
        ) : (
          <div className="wrap">
            <section className="hero">
              <div>
                <div className="kicker">{t("hero.kicker")}</div>
                {intro}
              </div>
              <div className="pos-mock">
                <div className="muted">{t("hero.live")}</div>
                <div className="screen">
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
                  <div>{t("hero.pay")}</div>
                </div>
              </div>
            </section>
          </div>
        )}
        <div className="wrap">
          <PromoBand
            plans={plans}
            offer={offer}
            festive={season !== null}
            note={t("billing.trialFirst")}
            action={
              <a className="btn promo-btn" href="#pricing">
                {t("promo.see")}
              </a>
            }
          />

          <section className="trust">
            <div>{t("trust.offline")}</div>
            <div>{t("trust.sync")}</div>
            <div>{t("trust.hw")}</div>
            <div>{t("trust.law")}</div>
          </section>

          {goods > 0 ? (
            <section className="card goods-base">
              <strong>{formatAmdAmount(goods)}</strong>
              <div>
                <h2>{t("goods.title")}</h2>
              </div>
            </section>
          ) : null}

          <section className="section" id="law">
            <h2>{t("law.title")}</h2>
            <p className="lead">{t("law.subtitle")}</p>
            <div className="grid-3">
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
            <h3 className="law-when">{t("law.when")}</h3>
            <ol className="law-dates">
              {LAW_DATES.map(([day, key]) => (
                <li key={day}>
                  <b>{formatDay(`${day}T00:00:00+04:00`, locale)}</b>
                  <span>{t(key)}</span>
                </li>
              ))}
            </ol>
            <p className="muted small">
              {t("law.whenNote")}{" "}
              <a className="source" href={LAW_SOURCE} target="_blank" rel="noopener noreferrer">
                {t("law.source")}: iravaban.net
              </a>
            </p>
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
            <PlanCards
              plans={plans}
              offer={offer}
              festive={season !== null}
              action={() => (
                <Link className="btn btn-primary" href="/register">
                  {t("pricing.cta")}
                </Link>
              )}
            />
          </section>

          <section className="section" id="contacts">
            <h2>{t("contacts.title")}</h2>
            <p className="lead">{t("contacts.subtitle")}</p>
            <ContactsBlock />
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
              <details className="faq">
                <summary>{t("faq.q5")}</summary>
                <p>{t("faq.a5")}</p>
              </details>
              <details className="faq">
                <summary>{t("faq.q6")}</summary>
                <p>{t("faq.a6")}</p>
              </details>
              <details className="faq">
                <summary>{t("faq.q7")}</summary>
                <p>{t("faq.a7")}</p>
              </details>
            </div>
          </section>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
