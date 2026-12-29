import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { DomainError } from "./domain";
import { EmailValidationError, isSixDigitOtp, normalizeOtpCode, requireEmail } from "./email";
import { newId, nowIso } from "./ids";
import { sendMail } from "./mailer";
import { OTP_EMAIL_TTL_MINUTES, renderOtpEmail } from "./otp-email";
import { mutateDb } from "./persistence";
import { rateLimit, rateLimitClear, rateLimitFail, rateLimitPeek } from "./rate-limit";
import { sessionSecret } from "./session";
import { siteContacts } from "./site-contacts";
import type { EmailOtp, OtpPurpose } from "./types";

const OTP_TTL_MS = OTP_EMAIL_TTL_MINUTES * 60 * 1000;
let lastTestCode: { email: string; code: string; purpose: OtpPurpose } | null = null;

function hashCode(email: string, code: string): string {
  return createHash("sha256")
    .update(`${email.toLowerCase()}:${code}:${sessionSecret()}`)
    .digest("hex");
}

function hashesEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isUnexpired(row: EmailOtp, now: number): boolean {
  const expiresAt = Date.parse(row.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt >= now;
}

export function peekLastTestOtp() {
  return lastTestCode;
}

function emailOrThrow(emailRaw: string): string {
  try {
    return requireEmail(emailRaw);
  } catch (error) {
    if (error instanceof EmailValidationError) throw new DomainError("invalid_email");
    throw error;
  }
}

const OTP_SEND_MAX = 3;
const OTP_VERIFY_MAX_FAILS = 5;

export async function sendEmailOtp(emailRaw: string, purpose: OtpPurpose): Promise<{ ok: true }> {
  const email = emailOrThrow(emailRaw);
  rateLimit(`otp-send:${email}:${purpose}`, OTP_SEND_MAX, OTP_TTL_MS);
  rateLimitClear(`otp-verify:${email}:${purpose}`);
  let skipMail = false;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await mutateDb({ who: { email }, otp: { email } }, (db) => {
    if (purpose === "login" && !db.users.some((user) => user.email === email)) {
      throw new DomainError("email_not_registered", 404);
    }
    if (purpose === "verify_email" && db.users.some((user) => user.email === email)) {
      throw new DomainError("email_taken", 409);
    }
    if (purpose === "recovery" && !db.users.some((user) => user.email === email)) {
      // не раскрываем, есть ли такая почта, и не шлём письма посторонним адресам
      skipMail = true;
      return;
    }
    const consumedAt = nowIso();
    for (const row of db.emailOtps) {
      if (row.email === email && row.purpose === purpose && !row.consumedAt) {
        row.consumedAt = consumedAt;
      }
    }
    db.emailOtps.push({
      id: newId(),
      email,
      codeHash: hashCode(email, code),
      purpose,
      expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(),
      consumedAt: null,
      createdAt: nowIso(),
    });
  });
  if (skipMail) return { ok: true };
  lastTestCode = { email, code, purpose };
  await sendMail({ to: email, ...renderOtpEmail(code, await siteContacts(), purpose === "admin") }).catch((error: Error) => {
    console.error("otp mail failed", error.message);
    throw new DomainError("mail_unavailable", 503);
  });
  return { ok: true };
}

export async function verifyEmailOtp(emailRaw: string, codeRaw: string, purpose: OtpPurpose): Promise<boolean> {
  const email = emailOrThrow(emailRaw);
  const code = normalizeOtpCode(codeRaw);
  const failKey = `otp-verify:${email}:${purpose}`;
  // после 5 неверных кодов текущий код считается сгоревшим: шестизначный код нельзя перебрать
  rateLimitPeek(failKey, OTP_VERIFY_MAX_FAILS);
  try {
    if (!isSixDigitOtp(code)) throw new DomainError("otp_invalid", 401);
    await mutateDb({ who: { email }, otp: { email } }, (db) => {
      const now = Date.now();
      const expected = hashCode(email, code);
      const match = db.emailOtps
        .filter((row) => row.email === email && row.purpose === purpose && !row.consumedAt && isUnexpired(row, now))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .find((row) => hashesEqual(row.codeHash, expected));
      if (!match) throw new DomainError("otp_invalid", 401);

      const consumedAt = nowIso();
      for (const row of db.emailOtps) {
        if (row.email === email && row.purpose === purpose && !row.consumedAt) {
          row.consumedAt = consumedAt;
        }
      }
      const user = db.users.find((item) => item.email === email);
      if (user && purpose === "verify_email") user.emailVerified = true;
    });
  } catch (error) {
    if (error instanceof DomainError && error.message === "otp_invalid") {
      const fails = rateLimitFail(failKey, OTP_TTL_MS);
      if (fails >= OTP_VERIFY_MAX_FAILS) {
        await mutateDb({ who: { email }, otp: { email } }, (db) => {
          const consumedAt = nowIso();
          for (const row of db.emailOtps) {
            if (row.email === email && row.purpose === purpose && !row.consumedAt) row.consumedAt = consumedAt;
          }
        });
      }
    }
    throw error;
  }
  rateLimitClear(failKey);
  return true;
}
