import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as googleStart } from "../../app/api/auth/google/route";
import { GET as googleCallback } from "../../app/api/auth/google/callback/route";
import { POST as loginRoute } from "../../app/api/auth/login/route";
import { POST as otpVerifyRoute } from "../../app/api/auth/otp/verify/route";
import { resetFileStoreForTestsAsync } from "../file-store";
import { registerStore } from "../domain";
import { readGooglePending, signGooglePending } from "../google-oauth";
import { peekLastTestOtp, sendEmailOtp, verifyEmailOtp } from "../otp";
import { rateLimit, resetRateLimitsForTests } from "../rate-limit";
import { sessionCookieHeader } from "../session";
import { emptyDatabase } from "../types";

const OWNER = {
  storeName: "Hardening Shop",
  ownerName: "Owner",
  email: "owner@hardening.am",
  password: "secret1",
  taxRegime: "turnover" as const,
  defaultDep: 1,
  consent: true,
  industries: ["grocery"],
};

function post(url: string, body: unknown, ip = "10.0.0.1") {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  });
}

describe("auth hardening", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    resetRateLimitsForTests();
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("rateLimit blocks after the maximum and recovers after the window", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) rateLimit("k", 3, 1000, t0);
    expect(() => rateLimit("k", 3, 1000, t0)).toThrowError("rate_limited");
    expect(() => rateLimit("k", 3, 1000, t0 + 1001)).not.toThrow();
  });

  it("password login is blocked after repeated wrong passwords for one email", async () => {
    await registerStore(OWNER);
    for (let i = 0; i < 10; i++) {
      const res = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: "wrong-pass" }));
      expect(res.status).toBe(401);
    }
    const blocked = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: OWNER.password }));
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: string }).error).toBe("rate_limited");
  });

  it("a successful login clears the failure counter", async () => {
    await registerStore(OWNER);
    for (let i = 0; i < 5; i++) {
      await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: "wrong-pass" }));
    }
    const good = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: OWNER.password }));
    expect(good.status).toBe(200);
  });

  it("an email code is burned after 5 wrong attempts, even if the right code is tried next", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "login");
    const real = peekLastTestOtp()!.code;
    const wrong = real === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      await expect(verifyEmailOtp(OWNER.email, wrong, "login")).rejects.toMatchObject({ message: i < 4 ? "otp_invalid" : "otp_invalid" });
    }
    await expect(verifyEmailOtp(OWNER.email, real, "login")).rejects.toMatchObject({ message: "rate_limited", status: 429 });
  });

  it("the code endpoint answers 429 and does not issue a session after repeated guesses", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "login");
    const real = peekLastTestOtp()!.code;
    const wrong = real === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) {
      await otpVerifyRoute(post("http://localhost/api/auth/otp/verify", { email: OWNER.email, code: wrong, purpose: "login" }));
    }
    const res = await otpVerifyRoute(post("http://localhost/api/auth/otp/verify", { email: OWNER.email, code: real, purpose: "login" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a fresh code works after a lockout once a new code is requested", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "login");
    const wrong = peekLastTestOtp()!.code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) await verifyEmailOtp(OWNER.email, wrong, "login").catch(() => undefined);
    await sendEmailOtp(OWNER.email, "login");
    await expect(verifyEmailOtp(OWNER.email, peekLastTestOtp()!.code, "login")).resolves.toBe(true);
  });

  it("the Google registration cookie cannot be forged and expires", () => {
    const profile = { googleId: "g-1", email: "new@shop.am", name: "New" };
    const signed = signGooglePending(profile);
    const withCookie = (value: string) => new Request("http://localhost/x", { headers: { cookie: `mp_google_pending=${encodeURIComponent(value)}` } });
    expect(readGooglePending(withCookie(signed))).toMatchObject({ email: "new@shop.am", googleId: "g-1" });

    const forgedBody = Buffer.from(JSON.stringify({ ...profile, email: "victim@shop.am", exp: Date.now() + 60_000 })).toString("base64url");
    expect(readGooglePending(withCookie(`${forgedBody}.${signed.split(".")[1]}`))).toBeNull();
    const legacy = Buffer.from(JSON.stringify(profile)).toString("base64url");
    expect(readGooglePending(withCookie(legacy))).toBeNull();
  });

  it("the Google start route redirects to Google and sets the state cookie", async () => {
    process.env.GOOGLE_CLIENT_ID = "test-client";
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
    try {
      const res = await googleStart();
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get("location")!);
      expect(location.host).toBe("accounts.google.com");
      const state = location.searchParams.get("state");
      expect(res.headers.get("set-cookie")).toContain(`mp_oauth_state=${state}`);
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  it("the Google callback rejects a missing or mismatched state", async () => {
    const noState = await googleCallback(new Request("http://localhost/api/auth/google/callback?code=abc"));
    expect(noState.headers.get("location")).toContain("/login?error=google");
    const mismatch = await googleCallback(
      new Request("http://localhost/api/auth/google/callback?code=abc&state=one", { headers: { cookie: "mp_oauth_state=two" } })
    );
    expect(mismatch.headers.get("location")).toContain("/login?error=google");
  });

  it("session cookie lifetime is in seconds and Secure in production", () => {
    const header = sessionCookieHeader("tok");
    expect(header).toContain("Max-Age=1209600");
    expect(header).toContain("HttpOnly");
    const prev = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = "production";
    try {
      expect(sessionCookieHeader("tok")).toContain("; Secure");
    } finally {
      (process.env as Record<string, string>).NODE_ENV = prev ?? "test";
    }
  });
});
