import { ok } from "@/lib/api";
import { jsonError } from "@/lib/rbac-http";
import { handleTelegramMessage, verifyWebhook, type TelegramCallback, type TelegramMessage } from "@/lib/telegram-bot";
import { handleInvoiceButton } from "@/lib/telegram-invoices";

/** Сюда Telegram присылает сообщения бота. Без секретной подписи, которую знают только сайт и Telegram, запрос отклоняется. */
export async function POST(request: Request) {
  if (!(await verifyWebhook(request.headers.get("x-telegram-bot-api-secret-token")))) return jsonError("forbidden", 403);
  try {
    const update = (await request.json()) as { message?: TelegramMessage; callback_query?: TelegramCallback };
    if (update.message) await handleTelegramMessage(update.message);
    if (update.callback_query) await handleInvoiceButton(update.callback_query);
  } catch (error) {
    // при ошибке Telegram повторял бы то же сообщение снова и снова, поэтому отвечаем «принято»
    console.error("telegram update failed", (error as Error).message);
  }
  return ok({ ok: true });
}
