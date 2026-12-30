import { createHmac, timingSafeEqual } from "node:crypto";
import type { Role } from "@marketpro/shared";

export const SESSION_COOKIE = "mp_session";
export const LOCALE_COOKIE = "mp_locale";

export interface SessionPayload {
  userId: string;
  organizationId: string;
  storeId: string;
  role: Role;
  name: string;
  branchId?: string | null;
  terminalId?: string | null;
  /** Бухгалтер, который ведёт этот магазин вместе с другими: `userId` тогда его, а не сотрудника. */
  guest?: boolean;
  exp: number;
}

const DEV_SECRET = "marketpro-dev-session-secret";

/** Секрет подписи сессий. В production без SESSION_SECRET сервер не должен подписывать ничего известным ключом. */
export function sessionSecret(): string {
  const value = process.env.SESSION_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    throw new Error("SESSION_SECRET is required when NODE_ENV=production.");
  }
  return DEV_SECRET;
}

function secret(): string {
  return sessionSecret();
}

function b64url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input) : input;
  return buf.toString("base64url");
}

export function signSession(payload: SessionPayload): string {
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readSession(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload.userId || !payload.storeId || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Готовый заголовок Set-Cookie для сессии: HttpOnly, Secure в production, Max-Age в секундах. */
export function sessionCookieHeader(token: string): string {
  const { maxAge, secure } = sessionCookieOptions();
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  };
}
