import { ImapFlow, type FetchMessageObject } from "imapflow";
import PostalMime, { type Address, type Attachment } from "postal-mime";
import { DomainError } from "./domain-error";
import { ownMailbox } from "./mailer";
import { readSetting, writeSetting } from "./platform-settings";
import { notifyOwner } from "./telegram-bot";

const IMAP_PORT = 993;
const TIMEOUT_MS = 15_000;
const SHOWN = 100;
/** Письмо больше этого целиком не читается: в админке нужен текст, а не архив фотографий. */
const MAX_BYTES = 15 * 1024 * 1024;
const SEEN_KEY = "mail-seen";
/** Сколько новых писем назвать в Telegram по отдельности. */
const NAMED = 5;

export interface LetterHead {
  uid: number;
  from: string;
  fromName: string;
  /** На какой адрес писали: support@ или legal@. */
  to: string;
  subject: string;
  date: string;
  seen: boolean;
  answered: boolean;
}

export interface Letter extends LetterHead {
  text: string;
  messageId: string;
  attachments: Array<{ name: string; bytes: number }>;
}

/** Один запрос к ящику: вошли, сделали дело, вышли. */
async function withInbox<T>(work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const box = await ownMailbox();
  if (!box) throw new DomainError("mail_off", 409);
  const client = new ImapFlow({
    host: box.host,
    port: IMAP_PORT,
    secure: true,
    auth: { user: box.user, pass: box.password },
    logger: false,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  // обрыв связи после ответа не должен ронять сайт
  client.on("error", (error: Error) => console.error("inbox", error.message));
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    try {
      return await work(client);
    } finally {
      lock.release();
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error("inbox failed", (error as Error).message);
    throw new DomainError((error as { authenticationFailed?: boolean }).authenticationFailed ? "mail_login" : "mail_inbox", 502);
  } finally {
    client.close();
  }
}

function head(message: FetchMessageObject): LetterHead {
  const { envelope, flags, uid } = message;
  const from = envelope?.from?.[0];
  return {
    uid,
    from: from?.address ?? "",
    fromName: from?.name ?? "",
    to: envelope?.to?.map((to) => to.address).filter(Boolean).join(", ") ?? "",
    subject: envelope?.subject ?? "",
    date: new Date(envelope?.date ?? message.internalDate ?? 0).toISOString(),
    seen: Boolean(flags?.has("\\Seen")),
    answered: Boolean(flags?.has("\\Answered")),
  };
}

export async function listLetters(): Promise<LetterHead[]> {
  return withInbox(async (client) => {
    const total = client.mailbox ? client.mailbox.exists : 0;
    if (total === 0) return [];
    const letters: LetterHead[] = [];
    for await (const message of client.fetch(`${Math.max(1, total - SHOWN + 1)}:*`, { uid: true, envelope: true, flags: true, internalDate: true })) letters.push(head(message));
    return letters.sort((a, b) => b.uid - a.uid);
  });
}

/** Текст вместо страницы: чужой HTML в админке не показывается. */
export function plainText(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function load(client: ImapFlow, uid: number) {
  const message = await client.fetchOne(String(uid), { uid: true, envelope: true, flags: true, internalDate: true, size: true }, { uid: true });
  if (!message) throw new DomainError("not_found", 404);
  if ((message.size ?? 0) > MAX_BYTES) throw new DomainError("mail_too_big", 413);
  const source = await client.fetchOne(String(uid), { source: true }, { uid: true });
  if (!source || !source.source) throw new DomainError("not_found", 404);
  return { message, mail: await PostalMime.parse(source.source) };
}

const bytesOf = (file: Attachment): Buffer => (typeof file.content === "string" ? Buffer.from(file.content) : Buffer.from(file.content as ArrayBuffer));

export async function readLetter(uid: number): Promise<Letter> {
  return withInbox(async (client) => {
    const { message, mail } = await load(client, uid);
    await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
    return {
      ...head(message),
      seen: true,
      text: mail.text?.trim() || plainText(mail.html ?? ""),
      messageId: mail.messageId ?? "",
      attachments: mail.attachments.map((file, i) => ({ name: file.filename || `file-${i + 1}`, bytes: bytesOf(file).length })),
    };
  });
}

export async function letterFile(uid: number, index: number): Promise<{ name: string; content: Buffer }> {
  return withInbox(async (client) => {
    const file = (await load(client, uid)).mail.attachments[index];
    if (!file) throw new DomainError("not_found", 404);
    return { name: file.filename || `file-${index + 1}`, content: bytesOf(file) };
  });
}

/** Кому отвечать: адрес для ответа, если он указан, иначе отправитель. */
function replyAddress(from?: Address, replyTo?: Address[]): string {
  return replyTo?.[0]?.address || from?.address || "";
}

/** Данные для ответа берутся из самого письма, а не из браузера. */
export async function replyTarget(uid: number): Promise<{ to: string; subject: string; messageId: string }> {
  return withInbox(async (client) => {
    const { mail } = await load(client, uid);
    const to = replyAddress(mail.from, mail.replyTo);
    if (!to) throw new DomainError("mail_no_address", 409);
    const subject = mail.subject ?? "";
    return { to, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, messageId: mail.messageId ?? "" };
  });
}

export async function markAnswered(uid: number): Promise<void> {
  await withInbox((client) => client.messageFlagsAdd(String(uid), ["\\Answered", "\\Seen"], { uid: true }));
}

interface Seen {
  user: string;
  uidValidity: string;
  lastUid: number;
}

/** О новых письмах владелец узнаёт в Telegram. При первом входе в ящик старые письма новыми не считаются. */
export async function announceLetters(): Promise<number> {
  const box = await ownMailbox();
  if (!box) return 0;
  const seen = await readSetting<Seen>(SEEN_KEY);
  const { fresh, next } = await withInbox(async (client) => {
    const mailbox = client.mailbox;
    if (!mailbox) return { fresh: [] as LetterHead[], next: null };
    const uidValidity = String(mailbox.uidValidity);
    const newest = mailbox.uidNext - 1;
    const same = seen?.user === box.user && seen.uidValidity === uidValidity;
    const letters: LetterHead[] = [];
    if (same && newest > seen.lastUid) {
      for await (const message of client.fetch(`${seen.lastUid + 1}:*`, { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true })) {
        if (message.uid > seen.lastUid && message.uid <= newest) letters.push(head(message));
      }
    }
    return { fresh: letters, next: same && newest <= seen.lastUid ? null : ({ user: box.user, uidValidity, lastUid: newest } satisfies Seen) };
  });
  if (next) await writeSetting(SEEN_KEY, next);
  for (const letter of fresh.slice(-NAMED)) await notifyOwner((t) => `✉️ ${t("bot.letter")}\n${letter.fromName ? `${letter.fromName}, ` : ""}${letter.from}\n${letter.subject}`);
  if (fresh.length > NAMED) await notifyOwner((t) => `✉️ ${t("bot.letters")}: ${fresh.length}`);
  return fresh.length;
}
