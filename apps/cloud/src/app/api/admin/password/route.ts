import { handleDomain, ok, readJson } from "@/lib/api";
import { resetAdminPassword, sendAdminCode } from "@/lib/password-reset";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { notifyOwner } from "@/lib/telegram-bot";

/** Новый пароль для /admin: без кода отправляет письмо, с кодом меняет пароль. */
export async function POST(request: Request) {
  try {
    rateLimit(`admin-password-ip:${clientIp(request)}`, 20, 10 * 60 * 1000);
    const body = await readJson<{ email?: string; code?: string; password?: string }>(request);
    if (body.code === undefined) await sendAdminCode(body.email ?? "");
    else {
      await resetAdminPassword(body.email ?? "", body.code, body.password ?? "");
      await notifyOwner((t) => `🔑 ${t("bot.adminPassword")}`);
    }
    return ok({ ok: true });
  } catch (error) {
    return handleDomain(error);
  }
}
