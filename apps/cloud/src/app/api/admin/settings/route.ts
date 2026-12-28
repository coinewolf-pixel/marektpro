import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { appUrl } from "@/lib/google-oauth";
import { isLocale } from "@/lib/i18n";
import { jsonError } from "@/lib/rbac-http";
import { saveContacts, storedContacts } from "@/lib/site-contacts";
import { botStatus, connectBot, disconnectBot, notifyOwner, sendTest, updateBot, type BotEvent } from "@/lib/telegram-bot";

/** Контакты сайта и Telegram-бот: только владелец платформы. */
export async function GET(request: Request) {
  if (!adminFromRequest(request)) return jsonError("forbidden", 403);
  return ok({ contacts: await storedContacts(), bot: await botStatus() });
}

export async function POST(request: Request) {
  const admin = adminFromRequest(request);
  if (!admin) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{
      action?: string;
      contacts?: Record<string, unknown>;
      token?: string;
      locale?: string;
      support?: boolean;
      events?: Partial<Record<BotEvent, boolean>>;
    }>(request);
    if (body.action === "contacts") {
      const { requisitesChanged } = await saveContacts(body.contacts ?? {});
      if (requisitesChanged) await notifyOwner((t) => `⚠️ ${t("bot.requisites")}\n${admin.email}`);
    } else if (body.action === "bot.connect") await connectBot(String(body.token ?? ""), appUrl(), isLocale(body.locale) ? body.locale : "hy");
    else if (body.action === "bot.disconnect") await disconnectBot();
    else if (body.action === "bot.update") await updateBot(body);
    else if (body.action === "bot.test") await sendTest();
    else return jsonError("bad_request", 400);
    return ok({ contacts: await storedContacts(), bot: await botStatus() });
  } catch (error) {
    return handleDomain(error);
  }
}
