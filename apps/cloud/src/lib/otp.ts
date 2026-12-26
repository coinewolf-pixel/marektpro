import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { DomainError } from "./domain";
import { EmailValidationError, isSixDigitOtp, normalizeOtpCode, requireEmail } from "./email";
import { newId, nowIso } from "./ids";
import { sendMail } from "./mailer";
import { OTP_EMAIL_TTL_MINUTES, renderOtpEmail } from "./otp-email";
import { mutateDb } from "./persistence";
import type { EmailOtp, OtpPurpose } from "./types";

const OTP_TTL_MS = OTP_EMAIL_TTL_MINUTES * 60 * 1000;
let lastTestCode: { email: string; code: string; purpose: OtpPurpose } | null = null;

function hashCode(email: string, code: string): string {
  return createHash("sha256")
    .update(`${email.toLowerCase()}:${code}:${process.env.SESSION_SECRET || "marketpro-dev-session-secret"}`)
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

export async function sendEmailOtp(emailRaw: string, purpose: OtpPurpose): Promise<{ ok: true }> {
  const email = emailOrThrow(emailRaw);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await mutateDb((db) => {
    if (purpose === "login" && !db.users.some((user) => user.email === email)) {
      throw new DomainError("email_not_registered", 404);
    }
    if (purpose === "verify_email" && db.users.some((user) => user.email === email)) {
      throw new DomainError("email_taken", 409);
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
  lastTestCode = { email, code, purpose };
  const message = renderOtpEmail(code);
  await sendMail({
    to: email,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  return { ok: true };
}

export async function verifyEmailOtp(emailRaw: string, codeRaw: string, purpose: OtpPurpose): Promise<boolean> {
  const email = emailOrThrow(emailRaw);
  const code = normalizeOtpCode(codeRaw);
  if (!isSixDigitOtp(code)) throw new DomainError("otp_invalid", 401);

  await mutateDb((db) => {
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
  return true;
}
