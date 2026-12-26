import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { DomainError } from "./domain";
import { newId, nowIso } from "./ids";
import { sendMail } from "./mailer";
import { OTP_EMAIL_TTL_MINUTES, renderOtpEmail } from "./otp-email";
import { mutateDb, readDb } from "./persistence";
import type { OtpPurpose } from "./types";

const OTP_TTL_MS = OTP_EMAIL_TTL_MINUTES * 60 * 1000;
let lastTestCode: { email: string; code: string; purpose: OtpPurpose } | null = null;

function hashCode(email: string, code: string): string {
  return createHash("sha256")
    .update(`${email.toLowerCase()}:${code}:${process.env.SESSION_SECRET || "marketpro-dev-session-secret"}`)
    .digest("hex");
}

export function peekLastTestOtp() {
  return lastTestCode;
}

export async function sendEmailOtp(emailRaw: string, purpose: OtpPurpose): Promise<{ ok: true }> {
  const email = emailRaw.trim().toLowerCase();
  if (!email.includes("@")) throw new DomainError("invalid_email");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await mutateDb((db) => {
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

export async function verifyEmailOtp(emailRaw: string, code: string, purpose: OtpPurpose): Promise<boolean> {
  const email = emailRaw.trim().toLowerCase();
  const db = await readDb();
  const now = Date.now();
  const match = [...db.emailOtps]
    .reverse()
    .find((row) => row.email === email && row.purpose === purpose && !row.consumedAt && new Date(row.expiresAt).getTime() >= now);
  if (!match) throw new DomainError("otp_invalid", 401);
  const actual = Buffer.from(hashCode(email, code.trim()));
  const expected = Buffer.from(match.codeHash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new DomainError("otp_invalid", 401);
  }
  await mutateDb((store) => {
    const row = store.emailOtps.find((item) => item.id === match.id);
    if (row) row.consumedAt = nowIso();
    const user = store.users.find((item) => item.email === email);
    if (user && purpose === "verify_email") user.emailVerified = true;
  });
  return true;
}
