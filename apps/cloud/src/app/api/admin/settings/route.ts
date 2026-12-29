import { adminFromRequest } from "@/lib/admin";
import { DomainError } from "@/lib/domain-error";
import { handleDomain, ok, readJson } from "@/lib/api";
import { billingAuto, runBillingCycle, saveBillingAuto } from "@/lib/billing-auto";
import { appUrl } from "@/lib/google-oauth";
import { ct, isLocale } from "@/lib/i18n";
import { idramStatus, removeIdram, saveIdram } from "@/lib/idram";
import { brandMail, mailLocales } from "@/lib/mail-layout";
import { mailConfigured, mailStatus, removeMail, saveMail, sendMail } from "@/lib/mailer";
import { newYearEnabled, saveNewYear } from "@/lib/new-year-store";
import { jsonError } from "@/lib/rbac-http";
import { saveContacts, siteContacts, storedContacts } from "@/lib/site-contacts";
import { botStatus, connectBot, disconnectBot, notifyOwner, sendTest, updateBot, type BotEvent } from "@/lib/telegram-bot";

/** Контакты сайта, Telegram-бот, автосчета и ключи Idram: только владелец платформы. */
const everything = async () => ({
  contacts: await storedContacts(),
  bot: await botStatus(),
  billing: { ...(await billingAuto()), mail: await mailConfigured() },
  mail: await mailStatus(),
  idram: await idramStatus(appUrl()),
  newYear: await newYearEnabled(),
});

export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  return ok(await everything());
}

export async function POST(request: Request) {
  const admin = await adminFromRequest(request);
  if (!admin) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{
      action?: string;
      contacts?: Record<string, unknown>;
      token?: string;
      locale?: string;
      support?: boolean;
      events?: Partial<Record<BotEvent, boolean>>;
      newYear?: boolean;
      billing?: { enabled?: boolean; suspend?: boolean };
      recAccount?: string;
      secretKey?: string;
      host?: string;
      port?: string;
      user?: string;
      password?: string;
    }>(request);
    if (body.action === "contacts") {
      const { requisitesChanged } = await saveContacts(body.contacts ?? {});
      if (requisitesChanged) await notifyOwner((t) => `⚠️ ${t("bot.requisites")}\n${admin.email}`);
    } else if (body.action === "bot.connect") await connectBot(String(body.token ?? ""), appUrl(), isLocale(body.locale) ? body.locale : "hy");
    else if (body.action === "bot.disconnect") await disconnectBot();
    else if (body.action === "bot.update") await updateBot(body);
    else if (body.action === "bot.test") await sendTest();
    else if (body.action === "billing") {
      const { enabled } = await saveBillingAuto(body.billing ?? {});
      if (enabled) void runBillingCycle().catch((error: Error) => console.error("billing cycle failed", error.message));
    } else if (body.action === "idram.save") {
      await saveIdram(body);
      await notifyOwner((t) => `⚠️ ${t("bot.idramChanged")}\n${admin.email}`);
    } else if (body.action === "idram.remove") await removeIdram();
    else if (body.action === "mail.save") {
      await saveMail(body);
      await notifyOwner((text) => `⚠️ ${text("bot.mailChanged")}\n${admin.email}`);
    } else if (body.action === "mail.remove") await removeMail();
    else if (body.action === "mail.test") {
      const letter = brandMail(
        {
          subject: `${ct("hy", "mail.testSubject")} / ${ct("ru", "mail.testSubject")}`,
          preview: ct("hy", "mail.testText"),
          parts: mailLocales(null).map((locale) => ({ locale, text: [ct(locale, "mail.testText")] })),
        },
        await siteContacts()
      );
      await sendMail({ to: admin.email, ...letter }).catch((error: Error) => {
        console.error("test mail failed", error.message);
        throw new DomainError("mail_connect");
      });
    }
    else if (body.action === "newYear") await saveNewYear(Boolean(body.newYear));
    else return jsonError("bad_request", 400);
    return ok(await everything());
  } catch (error) {
    return handleDomain(error);
  }
}
