import { createHmac, timingSafeEqual } from "node:crypto";
import { isSuperAdminEmail, setSuperAdminPassword } from "./admin";
import { DomainError } from "./domain";
import { appUrl, findUserByEmail } from "./google-oauth";
import { requireEmail, EmailValidationError } from "./email";
import { hashPassword } from "./password";
import { sendEmailOtp, verifyEmailOtp } from "./otp";
import { mutateDb, readDb } from "./persistence";
import { sessionSecret } from "./session";

export const MIN_PASSWORD_LENGTH = 6;
/** За этим паролем данные всех магазинов. */
export const MIN_ADMIN_PASSWORD_LENGTH = 10;

/** Чужой адрес получает такой же ответ, но без письма: по форме не узнать, чья почта у админки. */
export async function sendAdminCode(email: string): Promise<void> {
  if (isSuperAdminEmail(email)) await sendEmailOtp(email, "admin");
}

export async function resetAdminPassword(email: string, code: string, password: string): Promise<void> {
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) throw new DomainError("weak_password");
  if (!isSuperAdminEmail(email)) throw new DomainError("otp_invalid", 401);
  await verifyEmailOtp(email, code, "admin");
  await setSuperAdminPassword(email, password);
}

/**
 * Сброс пароля по коду из письма. Один и тот же аккаунт входит и на сайте, и в Windows-программе,
 * поэтому пароль нужен всем, в том числе тем, кто регистрировался через Google.
 */
export async function resetPasswordWithCode(emailRaw: string, code: string, newPassword: string): Promise<void> {
  let email: string;
  try {
    email = requireEmail(emailRaw);
  } catch (error) {
    if (error instanceof EmailValidationError) throw new DomainError("invalid_email");
    throw error;
  }
  requirePassword(newPassword);
  if (!(await findUserByEmail(email))) throw new DomainError("otp_invalid", 401);
  await verifyEmailOtp(email, code, "recovery");
  await mutateDb({ who: { email } }, (db) => {
    const user = db.users.find((item) => item.email === email);
    if (!user) throw new DomainError("otp_invalid", 401);
    user.passwordHash = hashPassword(newPassword);
    user.emailVerified = true;
  });
}

function requirePassword(password: string): void {
  if (!password || password.length < MIN_PASSWORD_LENGTH) throw new DomainError("weak_password");
}

const LINK_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** В подпись входит прежний пароль: как только он сменился, ссылка больше не работает. */
function linkSignature(body: string, passwordHash: string | null | undefined): Buffer {
  return createHmac("sha256", sessionSecret()).update(`password-link:${body}:${passwordHash ?? ""}`).digest();
}

/**
 * Одноразовая ссылка на новый пароль на сутки. Её передают человеку, когда письмо не доходит:
 * сам пароль придумывает он, и никто другой его не знает.
 */
export async function passwordLink(userId: string): Promise<{ url: string; expiresAt: string }> {
  const user = (await readDb({ who: { userId } })).users.find((u) => u.id === userId);
  if (!user) throw new DomainError("not_found", 404);
  const expires = Date.now() + LINK_LIFETIME_MS;
  const body = Buffer.from(`${userId}|${expires}`).toString("base64url");
  const key = `${body}.${linkSignature(body, user.passwordHash).toString("base64url")}`;
  // после решётки: ключ не попадает ни в журналы сервера, ни в адрес, который видят другие сайты
  return { url: `${appUrl().replace(/\/+$/, "")}/forgot#key=${key}`, expiresAt: new Date(expires).toISOString() };
}

export async function resetPasswordWithLink(key: string, newPassword: string): Promise<void> {
  requirePassword(newPassword);
  const [body = "", signature = ""] = key.split(".");
  const [userId = "", expires = ""] = Buffer.from(body, "base64url").toString("utf8").split("|");
  if (!userId || !(Number(expires) > Date.now())) throw new DomainError("link_invalid", 401);
  await mutateDb({ who: { userId } }, (db) => {
    const user = db.users.find((u) => u.id === userId);
    const expected = linkSignature(body, user?.passwordHash);
    const given = Buffer.from(signature, "base64url");
    if (!user || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new DomainError("link_invalid", 401);
    user.passwordHash = hashPassword(newPassword);
  });
}
