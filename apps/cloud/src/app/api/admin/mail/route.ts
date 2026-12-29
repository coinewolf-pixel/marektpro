import { adminFromRequest } from "@/lib/admin";
import { handleDomain, ok, readJson } from "@/lib/api";
import { DomainError } from "@/lib/domain-error";
import { listLetters, markAnswered, readLetter, replyTarget } from "@/lib/mail-inbox";
import { brandMail } from "@/lib/mail-layout";
import { mailStatus, sendMail } from "@/lib/mailer";
import { jsonError } from "@/lib/rbac-http";
import { siteContacts } from "@/lib/site-contacts";

const MAX_REPLY = 20_000;

/** Ящик поддержки: список писем или одно письмо (`?uid=`). Только владелец платформы. */
export async function GET(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const uid = new URL(request.url).searchParams.get("uid");
    if (uid !== null) return ok({ letter: await readLetter(number(uid)) });
    return ok({ letters: await listLetters(), mailbox: (await mailStatus()).user });
  } catch (error) {
    return handleDomain(error);
  }
}

/** Ответ уходит с адреса поддержки тому, кто написал. */
export async function POST(request: Request) {
  if (!(await adminFromRequest(request))) return jsonError("forbidden", 403);
  try {
    const body = await readJson<{ uid?: number; text?: string }>(request);
    const uid = number(body.uid);
    const text = String(body.text ?? "").trim();
    if (!text || text.length > MAX_REPLY) throw new DomainError("mail_text");
    const { to, subject, messageId } = await replyTarget(uid);
    try {
      // подвал с данными компании на том языке, на котором написан ответ
      const locale = /[\u0531-\u058f]/.test(text) ? "hy" : "ru";
      const letter = brandMail({ subject, preview: text.slice(0, 90), parts: [{ locale, text: text.split(/\n{2,}/) }] }, await siteContacts());
      await sendMail({ to, ...letter, ...(messageId ? { inReplyTo: messageId } : {}) });
    } catch (error) {
      console.error("reply failed", (error as Error).message);
      throw new DomainError("mail_failed", 502);
    }
    // ответ уже ушёл: отметка в ящике вторична
    await markAnswered(uid).catch(() => undefined);
    return ok({ sentTo: to });
  } catch (error) {
    return handleDomain(error);
  }
}

function number(value: unknown): number {
  const uid = Number(value);
  if (!Number.isInteger(uid) || uid < 1) throw new DomainError("not_found", 404);
  return uid;
}
