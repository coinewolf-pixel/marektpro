import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "./domain-error";
import { ct, type CloudI18nKey, type Locale } from "./i18n";
import { readSetting, writeSetting } from "./platform-settings";
import { rateLimit } from "./rate-limit";
import { seal, unseal } from "./secret-box";
import { sessionSecret } from "./session";

/**
 * Telegram-бот платформы. Подключает его только владелец MarketPro в /admin/settings:
 *  - пишет владельцу о новых магазинах и счетах на оплату;
 *  - передаёт ему вопросы магазинов, а его ответы отправляет обратно.
 * Токен хранится зашифрованным и наружу не отдаётся никогда.
 */
const KEY = "telegram-bot";

export type BotEvent = "newStore" | "invoice";

interface StoredBot {
  token: string;
  username: string;
  name: string;
  ownerChatId: number | null;
  ownerName: string;
  /** Язык, на котором бот пишет владельцу. */
  locale: Locale;
  linkCode: string;
  support: boolean;
  events: Record<BotEvent, boolean>;
}

/** То, что видит админка: без токена. */
export interface BotStatus {
  username: string;
  name: string;
  linked: boolean;
  ownerName: string;
  linkUrl: string;
  support: boolean;
  events: Record<BotEvent, boolean>;
  problem: string | null;
}

const SECRET = "telegram-bot";

/** Что присылает Telegram: сообщения и нажатия кнопок под счетами. */
const UPDATES = ["message", "callback_query"];

/** Подпись, по которой сайт узнаёт, что запрос пришёл от Telegram. */
function webhookSecret(token: string): string {
  return createHmac("sha256", sessionSecret()).update(`telegram-webhook:${token}`).digest("hex");
}

async function call<T>(token: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const base = process.env.TELEGRAM_API_URL || "https://api.telegram.org";
  let data: { ok: boolean; result?: T; description?: string; error_code?: number };
  try {
    const res = await fetch(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(8000),
    });
    data = (await res.json()) as typeof data;
  } catch {
    // текст ошибки fetch содержит адрес с токеном, поэтому дальше он не идёт
    throw new DomainError("telegram_unreachable", 502);
  }
  if (!data.ok) throw new DomainError(data.error_code === 401 || data.error_code === 404 ? "telegram_token" : "telegram_refused", 400);
  return data.result as T;
}

const stored = () => readSetting<StoredBot>(KEY);

async function connected(): Promise<{ bot: StoredBot; token: string } | null> {
  const bot = await stored();
  const token = bot ? unseal(SECRET, bot.token) : null;
  return bot && token ? { bot, token } : null;
}

export async function connectBot(rawToken: string, siteUrl: string, locale: Locale): Promise<void> {
  const token = rawToken.trim();
  if (!/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(token)) throw new DomainError("telegram_token");
  const me = await call<{ id: number; username: string; first_name: string }>(token, "getMe");
  await call(token, "setWebhook", {
    url: `${siteUrl.replace(/\/+$/, "")}/api/telegram/webhook`,
    secret_token: webhookSecret(token),
    allowed_updates: UPDATES,
    drop_pending_updates: true,
  });
  await writeSetting(KEY, {
    token: seal(SECRET, token),
    username: me.username,
    name: me.first_name,
    ownerChatId: null,
    ownerName: "",
    locale,
    linkCode: randomBytes(12).toString("base64url"),
    support: true,
    events: { newStore: true, invoice: true },
  } satisfies StoredBot);
}

export async function disconnectBot(): Promise<void> {
  const link = await connected();
  // бот мог быть удалён в самом Telegram: убрать его у себя это не мешает
  if (link) await call(link.token, "deleteWebhook").catch(() => undefined);
  await writeSetting(KEY, null);
}

export async function updateBot(patch: { support?: boolean; events?: Partial<Record<BotEvent, boolean>> }): Promise<void> {
  const bot = await stored();
  if (!bot) throw new DomainError("telegram_missing", 404);
  await writeSetting(KEY, {
    ...bot,
    support: patch.support ?? bot.support,
    events: { newStore: patch.events?.newStore ?? bot.events.newStore, invoice: patch.events?.invoice ?? bot.events.invoice },
  } satisfies StoredBot);
}

export async function botStatus(): Promise<BotStatus | null> {
  const bot = await stored();
  if (!bot) return null;
  const token = unseal(SECRET, bot.token);
  let problem: string | null = token ? null : "token";
  if (token) {
    try {
      const info = await call<{ url: string; allowed_updates?: string[]; last_error_date?: number; last_error_message?: string }>(token, "getWebhookInfo");
      // бот подключили до появления кнопок под счетами: дописываем их в подписку на том же адресе
      if (info.url && info.allowed_updates && !info.allowed_updates.includes("callback_query")) {
        await call(token, "setWebhook", { url: info.url, secret_token: webhookSecret(token), allowed_updates: UPDATES });
      }
      if (!info.url) problem = "webhook";
      else if (info.last_error_date && Date.now() / 1000 - info.last_error_date < 3600) problem = info.last_error_message ?? "webhook";
    } catch (error) {
      problem = error instanceof DomainError && error.message === "telegram_token" ? "token" : "unreachable";
    }
  }
  return {
    username: bot.username,
    name: bot.name,
    linked: bot.ownerChatId !== null,
    ownerName: bot.ownerName,
    linkUrl: bot.linkCode ? `https://t.me/${bot.username}?start=${bot.linkCode}` : "",
    support: bot.support,
    events: bot.events,
    problem,
  };
}

/** Имя бота для кнопок «Поддержка»; пока владелец не подключил свой чат, вопросы было бы некому читать. */
export async function botSupportHandle(): Promise<string | null> {
  const bot = await stored();
  return bot?.support && bot.ownerChatId !== null ? `@${bot.username}` : null;
}

export async function sendTest(): Promise<void> {
  const link = await connected();
  if (!link || link.bot.ownerChatId === null) throw new DomainError("telegram_not_linked", 409);
  await call(link.token, "sendMessage", { chat_id: link.bot.ownerChatId, text: `✅ ${ct(link.bot.locale, "bot.test")}` });
}

/** Сообщение владельцу. Продажа, регистрация и счёт не зависят от Telegram, поэтому ошибка только пишется в журнал. */
export async function notifyOwner(
  compose: (t: (key: CloudI18nKey) => string) => string,
  event?: BotEvent,
  buttons?: (t: (key: CloudI18nKey) => string) => TelegramButton[][]
): Promise<void> {
  try {
    const link = await connected();
    if (!link || link.bot.ownerChatId === null || (event && !link.bot.events[event])) return;
    const t = (key: CloudI18nKey) => ct(link.bot.locale, key);
    await call(link.token, "sendMessage", {
      chat_id: link.bot.ownerChatId,
      text: compose(t).slice(0, 3900),
      disable_web_page_preview: true,
      ...(buttons ? { reply_markup: { inline_keyboard: buttons(t) } } : {}),
    });
  } catch (error) {
    console.error("telegram notify failed", (error as Error).message);
  }
}

export interface TelegramButton {
  text: string;
  callback_data: string;
}

export interface TelegramCallback {
  id: string;
  from: { id: number };
  data?: string;
  message?: { message_id: number; chat: { id: number; type: string } };
}

/** Кнопка под сообщением владельцу. Нажатия из любого другого чата ничего не делают. */
export async function answerOwnerButton(
  query: TelegramCallback,
  act: (t: (key: CloudI18nKey) => string) => Promise<{ text: string; buttons: TelegramButton[][] } | null>
): Promise<void> {
  const link = await connected();
  if (!link) return;
  const { bot, token } = link;
  const chat = query.message?.chat;
  const owner = bot.ownerChatId !== null && chat?.type === "private" && chat.id === bot.ownerChatId && query.from.id === bot.ownerChatId;
  try {
    const next = owner ? await act((key) => ct(bot.locale, key)) : null;
    if (next) {
      await call(token, "editMessageText", { chat_id: chat!.id, message_id: query.message!.message_id, text: next.text.slice(0, 3900), reply_markup: { inline_keyboard: next.buttons } });
    }
  } finally {
    // без ответа кнопка в Telegram крутится до таймаута
    await call(token, "answerCallbackQuery", { callback_query_id: query.id }).catch(() => undefined);
  }
}

export interface TelegramMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean };
  text?: string;
  caption?: string;
  reply_to_message?: { text?: string; caption?: string };
}

/** Язык того, кто пишет, неизвестен, поэтому магазинам отвечаем сразу на двух. */
const both = (key: CloudI18nKey) => `${ct("hy", key)}\n\n${ct("ru", key)}`;

export async function verifyWebhook(header: string | null): Promise<boolean> {
  const link = await connected();
  if (!link || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(webhookSecret(link.token));
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Одно входящее сообщение. Чат с магазином узнаём по номеру #id, поэтому таблица переписок не нужна.
 * Номер читаем только в самом конце: его ставит бот, а выше может стоять чужой номер, вписанный отправителем.
 */
export async function handleTelegramMessage(message: TelegramMessage): Promise<void> {
  const link = await connected();
  if (!link || message.chat.type !== "private" || message.from?.is_bot) return;
  const { bot, token } = link;
  const chatId = message.chat.id;
  const say = (chat: number, text: string) => call(token, "sendMessage", { chat_id: chat, text });
  const text = (message.text ?? "").trim();
  const t = (key: CloudI18nKey) => ct(bot.locale, key);
  const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ") || "Telegram";

  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
  if (start?.[1] && bot.linkCode && start[1] === bot.linkCode) {
    // код одноразовый: ссылка, попавшая к другому человеку, второй раз не сработает
    await writeSetting(KEY, { ...bot, ownerChatId: chatId, ownerName: name, linkCode: "" } satisfies StoredBot);
    await say(chatId, `✅ ${t("bot.linked")}\n\n${t("bot.help")}`);
    return;
  }

  if (chatId === bot.ownerChatId) {
    const target = /#id(\d{3,15})\s*$/.exec(message.reply_to_message?.text ?? "")?.[1];
    if (!target) return void (await say(chatId, t("bot.help")));
    try {
      await call(token, "copyMessage", { chat_id: Number(target), from_chat_id: chatId, message_id: message.message_id });
    } catch {
      await say(chatId, t("bot.undelivered"));
    }
    return;
  }

  if (start) return void (await say(chatId, both("bot.greeting")));
  if (bot.ownerChatId === null) return;
  rateLimit(`telegram:${chatId}`, 30, 10 * 60_000);
  const who = `${name}${message.from?.username ? ` (@${message.from.username})` : ""}`;
  await say(bot.ownerChatId, `💬 ${who}\n${text ? text.slice(0, 3500) : `${t("bot.file")} ⬇️`}\n\n#id${chatId}`);
  if (!text) await call(token, "copyMessage", { chat_id: bot.ownerChatId, from_chat_id: chatId, message_id: message.message_id });
  await say(chatId, both("bot.received"));
}
