import { formatAmdAmount } from "@marketpro/shared";
import { periodEnd } from "./billing";
import type { SiteContacts } from "./contacts";
import { formatDay } from "./format";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { greeting } from "./invoice-mail";
import { brandMail, mailLocales, type MailPart } from "./mail-layout";
import { siteUrl } from "./site-url";
import { mailConfigured, sendMail } from "./mailer";
import { readDb } from "./persistence";
import { readSetting, writeSetting } from "./platform-settings";
import { raiseFor } from "./price-change";
import { siteContacts } from "./site-contacts";
import type { Store, TariffPlan, User } from "./types";

const KEY = "price-notices";
const TRIES = 5;
/** Давно брошенным магазинам не пишем. */
const FORGET_MS = 30 * 86_400_000;

/** Кому уже написали об объявленном повышении; ключ это тариф, а новая дата начинает рассылку заново. */
type Sent = Record<string, { at: string; done: string[]; tries: Record<string, number> }>;

export function renderPriceMail(input: {
  store: Pick<Store, "name">;
  owner: Pick<User, "name" | "locale">;
  plan: Pick<TariffPlan, "nameHy" | "nameRu">;
  at: string;
  oldAmd: number;
  newAmd: number;
  contacts: SiteContacts;
}) {
  const locales = mailLocales(input.owner.locale);
  const part = (locale: Locale): MailPart => {
    const t = (key: CloudI18nKey) => ct(locale, key);
    const plan = locale === "hy" ? input.plan.nameHy : input.plan.nameRu;
    const day = formatDay(input.at, locale);
    const fill = (key: CloudI18nKey) =>
      t(key).replace("{date}", day).replace("{plan}", plan).replace("{new}", formatAmdAmount(input.newAmd)).replace("{old}", formatAmdAmount(input.oldAmd));
    return {
      locale,
      greeting: greeting(locale, input.owner.name, input.store.name),
      text: [fill("price.mail"), fill("price.mailKeep")],
      button: { label: t("price.payNow"), url: siteUrl("/app/billing") },
      after: [t("mail.questions"), t("mail.regards")],
    };
  };
  const subject = (locale: Locale) => ct(locale, "price.mailSubject").replace("{date}", formatDay(input.at, locale));
  return brandMail({ subject: locales.map(subject).join(" / "), preview: `${formatAmdAmount(input.oldAmd)} ֏ → ${formatAmdAmount(input.newAmd)} ֏`, parts: locales.map(part) }, input.contacts);
}

let running = false;

/** Письма о повышении. Каждый магазин получает одно письмо; в кабинете предупреждение видно сразу и без почты. */
export async function sendPriceNotices(now = Date.now()): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    if (!(await mailConfigured())) return 0;
    const db = await readDb({ everyone: true });
    const announced = db.tariffPlans.filter((plan) => plan.nextPriceAt && Date.parse(plan.nextPriceAt) > now);
    if (announced.length === 0) return 0;
    const contacts = await siteContacts();
    const sent: Sent = { ...((await readSetting<Sent>(KEY)) ?? {}) };
    let mailed = 0;
    for (const plan of announced) {
      const log = sent[plan.code]?.at === plan.nextPriceAt ? sent[plan.code]! : { at: plan.nextPriceAt!, done: [], tries: {} };
      sent[plan.code] = log;
      for (const sub of db.subscriptions) {
        const raise = sub.planId === plan.code ? raiseFor(plan, sub.extraTills, now) : null;
        if (!raise || log.done.includes(sub.organizationId) || (log.tries[sub.organizationId] ?? 0) >= TRIES || periodEnd(sub) < now - FORGET_MS) continue;
        const store = db.stores.find((s) => s.organizationId === sub.organizationId);
        const owner = store && db.users.find((u) => u.storeId === store.id && u.role === "owner");
        if (!store || !owner?.email) continue;
        try {
          await sendMail({ to: owner.email, ...renderPriceMail({ store, owner, plan, ...raise, contacts }) });
          log.done.push(sub.organizationId);
          mailed += 1;
        } catch (error) {
          log.tries[sub.organizationId] = (log.tries[sub.organizationId] ?? 0) + 1;
          console.error("price notice failed", (error as Error).message);
        }
        // пишем после каждого письма: если сайт перезапустят посреди рассылки, никто не получит второе
        await writeSetting(KEY, sent);
      }
    }
    return mailed;
  } finally {
    running = false;
  }
}
