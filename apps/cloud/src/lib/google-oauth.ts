import { DomainError, loginUser } from "./domain";
import { mutateDb, readDb } from "./persistence";
import { hashPassword } from "./password";
import { newId } from "./ids";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "./session";

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function appUrl(): string {
  return process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

export function googleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    redirect_uri: `${appUrl()}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(code: string): Promise<{ googleId: string; email: string; name: string }> {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
    redirect_uri: `${appUrl()}/api/auth/google/callback`,
    grant_type: "authorization_code",
  });
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!tokenRes.ok) throw new DomainError("google_oauth_failed", 401);
  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) throw new DomainError("google_oauth_failed", 401);
  const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) throw new DomainError("google_oauth_failed", 401);
  const profile = (await profileRes.json()) as { id?: string; email?: string; name?: string; verified_email?: boolean };
  if (!profile.id || !profile.email || profile.verified_email === false) throw new DomainError("google_oauth_failed", 401);
  return { googleId: profile.id, email: profile.email.toLowerCase(), name: profile.name || profile.email };
}

export async function loginOrAttachGoogle(profile: { googleId: string; email: string; name: string }) {
  const who = { googleId: profile.googleId, email: profile.email };
  const db = await readDb({ who });
  const existing = db.users.find((u) => u.googleId === profile.googleId || u.email === profile.email);
  if (existing) {
    await mutateDb({ who }, (store) => {
      const user = store.users.find((u) => u.id === existing.id);
      if (user) {
        user.googleId = profile.googleId;
        user.email = profile.email;
        user.emailVerified = true;
      }
    });
    const refreshed = (await readDb({ who: { userId: existing.id } })).users.find((u) => u.id === existing.id)!;
    const { passwordHash: _, pinHash: __, ...pub } = refreshed;
    return pub;
  }
  return { pending: true as const, ...profile };
}

export async function findUserByEmail(raw: string) {
  const email = raw.trim().toLowerCase();
  const db = await readDb({ who: { email } });
  const user = db.users.find((u) => u.email === email);
  if (!user) return null;
  const { passwordHash: _, pinHash: __, ...pub } = user;
  return pub;
}

export function readCookie(request: Request, name: string): string | null {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

const GOOGLE_PENDING_TTL_MS = 30 * 60 * 1000;

function pendingSignature(body: string): string {
  return createHmac("sha256", sessionSecret()).update(`google-pending:${body}`).digest("base64url");
}

/** Подписанное значение cookie: подделать данные Google-регистрации без ключа сервера нельзя. */
export function signGooglePending(profile: { googleId: string; email: string; name: string }): string {
  const body = Buffer.from(JSON.stringify({ ...profile, exp: Date.now() + GOOGLE_PENDING_TTL_MS })).toString("base64url");
  return `${body}.${pendingSignature(body)}`;
}

export function readGooglePending(request: Request): { googleId: string; email: string; name: string } | null {
  const raw = readCookie(request, "mp_google_pending");
  if (!raw) return null;
  try {
    const [body, sig] = raw.split(".");
    if (!body || !sig) return null;
    const expected = Buffer.from(pendingSignature(body));
    const actual = Buffer.from(sig);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      googleId?: string;
      email?: string;
      name?: string;
      exp?: number;
    };
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    if (!parsed.googleId || !parsed.email) return null;
    return {
      googleId: parsed.googleId,
      email: parsed.email.trim().toLowerCase(),
      name: parsed.name || parsed.email,
    };
  } catch {
    return null;
  }
}

void loginUser;
void hashPassword;
void newId;
