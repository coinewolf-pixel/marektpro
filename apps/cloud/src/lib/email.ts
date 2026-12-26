const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class EmailValidationError extends Error {
  status = 400;
  constructor(message = "invalid_email") {
    super(message);
  }
}

export function normalizeEmail(raw: string | undefined | null): string {
  return (raw ?? "").trim().toLowerCase();
}

export function isValidEmail(raw: string | undefined | null): boolean {
  const email = normalizeEmail(raw);
  return email.length > 3 && email.length <= 254 && EMAIL_RE.test(email);
}

export function requireEmail(raw: string | undefined | null): string {
  const email = normalizeEmail(raw);
  if (!isValidEmail(email)) throw new EmailValidationError("invalid_email");
  return email;
}

export function normalizeOtpCode(raw: string | undefined | null): string {
  return (raw ?? "").replace(/\s+/g, "");
}

export function isSixDigitOtp(raw: string | undefined | null): boolean {
  return /^\d{6}$/.test(normalizeOtpCode(raw));
}
