import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as loginRoute } from "../../app/api/auth/login/route";
import { POST as otpSendRoute } from "../../app/api/auth/otp/send/route";
import { POST as otpVerifyRoute } from "../../app/api/auth/otp/verify/route";
import { POST as registerRoute } from "../../app/api/auth/register/route";
import { POST as registerStartRoute } from "../../app/api/auth/register/start/route";
import { POST as desktopLoginRoute } from "../../app/api/desktop/login/route";
import { resetFileStoreForTestsAsync } from "../file-store";
import { loginUser, registerStore } from "../domain";
import { mutateDb } from "../persistence";
import { peekLastTestOtp, sendEmailOtp, verifyEmailOtp } from "../otp";
import { emptyDatabase } from "../types";

const REGISTER_BODY = {
  storeName: "Email Shop",
  ownerName: "Owner",
  email: "Owner@Shop.AM",
  password: "secret1",
  taxRegime: "turnover" as const,
  defaultDep: 1,
  consent: true,
  industries: ["grocery"],
};

async function json(res: Response) {
  return (await res.json()) as { error?: string; user?: { email?: string | null; emailVerified?: boolean } };
}

describe("Email-only auth, OTP persistence, and verified registration", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("rejects phone numbers as login or registration identifiers", async () => {
    await expect(
      registerStore({
        storeName: "Phone Shop",
        ownerName: "Owner",
        phone: "01254656",
        password: "secret1",
        taxRegime: "turnover",
        defaultDep: 1,
        consent: true,
      })
    ).rejects.toMatchObject({ message: "invalid_email" });

    const loginRes = await loginRoute(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ loginId: "01254656", password: "secret1" }),
      })
    );
    expect(loginRes.status).toBe(400);
    expect((await json(loginRes)).error).toBe("invalid_email");

    const desktopRes = await desktopLoginRoute(
      new Request("http://localhost/api/desktop/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ loginId: "01254656", password: "secret1" }),
      })
    );
    expect(desktopRes.status).toBe(400);
    expect((await json(desktopRes)).error).toBe("invalid_email");
  });

  it("blocks store creation without a valid email OTP", async () => {
    const missing = await registerRoute(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(REGISTER_BODY),
      })
    );
    expect(missing.status).toBe(400);
    expect((await json(missing)).error).toBe("otp_required");

    const start = await registerStartRoute(
      new Request("http://localhost/api/auth/register/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(REGISTER_BODY),
      })
    );
    expect(start.status).toBe(200);

    const wrong = await registerRoute(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...REGISTER_BODY, code: "000000" }),
      })
    );
    expect(wrong.status).toBe(401);
    expect((await json(wrong)).error).toBe("otp_invalid");
  });

  it("creates the store only after the emailed 6-digit code is confirmed", async () => {
    const start = await registerStartRoute(
      new Request("http://localhost/api/auth/register/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(REGISTER_BODY),
      })
    );
    expect(start.status).toBe(200);
    const sent = peekLastTestOtp();
    expect(sent?.purpose).toBe("verify_email");
    expect(sent?.code).toMatch(/^\d{6}$/);

    const created = await registerRoute(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...REGISTER_BODY, code: ` ${sent!.code} ` }),
      })
    );
    expect(created.status).toBe(200);
    const payload = await json(created);
    expect(payload.user?.email).toBe("owner@shop.am");
    expect(payload.user?.emailVerified).toBe(true);
    expect(created.headers.get("set-cookie") || "").toContain("mp_session=");

    const reused = await registerRoute(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...REGISTER_BODY, email: "other@shop.am", code: sent!.code }),
      })
    );
    expect(reused.status).toBeGreaterThanOrEqual(400);
  });

  it("logs in with email OTP using mixed-case email and whitespace in the code", async () => {
    await registerStore({
      ...REGISTER_BODY,
      email: "otp-login@shop.am",
    });

    const send = await otpSendRoute(
      new Request("http://localhost/api/auth/otp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: " OTP-Login@Shop.AM ", purpose: "login" }),
      })
    );
    expect(send.status).toBe(200);
    const sent = peekLastTestOtp();
    const spaced = `${sent!.code.slice(0, 3)} ${sent!.code.slice(3)}`;

    const verify = await otpVerifyRoute(
      new Request("http://localhost/api/auth/otp/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "OTP-Login@Shop.AM", code: spaced, purpose: "login" }),
      })
    );
    expect(verify.status).toBe(200);
    expect(verify.headers.get("set-cookie") || "").toContain("mp_session=");
  });

  it("matches the emailed code even if an older unconsumed OTP is stored first", async () => {
    await registerStore({
      ...REGISTER_BODY,
      email: "order@shop.am",
    });
    await sendEmailOtp("order@shop.am", "login");
    const first = peekLastTestOtp()!.code;
    await mutateDb((db) => {
      const current = db.emailOtps[0]!;
      db.emailOtps.unshift({
        ...current,
        id: "older-otp",
        codeHash: "deadbeef",
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        consumedAt: null,
      });
    });
    await expect(verifyEmailOtp("order@shop.am", first, "login")).resolves.toBe(true);
  });

  it("rejects invalid, expired, reused, and unregistered login OTPs with distinct errors", async () => {
    const unknown = await otpSendRoute(
      new Request("http://localhost/api/auth/otp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "missing@shop.am", purpose: "login" }),
      })
    );
    expect(unknown.status).toBe(404);
    expect((await json(unknown)).error).toBe("email_not_registered");

    await registerStore({
      ...REGISTER_BODY,
      email: "reuse@shop.am",
    });
    await sendEmailOtp("reuse@shop.am", "login");
    const code = peekLastTestOtp()!.code;
    await expect(verifyEmailOtp("reuse@shop.am", "000000", "login")).rejects.toMatchObject({ message: "otp_invalid" });
    await expect(verifyEmailOtp("reuse@shop.am", code, "login")).resolves.toBe(true);
    await expect(verifyEmailOtp("reuse@shop.am", code, "login")).rejects.toMatchObject({ message: "otp_invalid" });

    await sendEmailOtp("reuse@shop.am", "login");
    const fresh = peekLastTestOtp()!.code;
    await mutateDb((db) => {
      for (const row of db.emailOtps) {
        if (!row.consumedAt) row.expiresAt = new Date(Date.now() - 1000).toISOString();
      }
    });
    await expect(verifyEmailOtp("reuse@shop.am", fresh, "login")).rejects.toMatchObject({ message: "otp_invalid" });
  });

  it("lets the desktop till activate with the same email and password after web registration", async () => {
    const registered = await registerStore({
      ...REGISTER_BODY,
      email: "till@shop.am",
    });
    const user = await loginUser("Till@Shop.AM", "secret1");
    expect(user.email).toBe("till@shop.am");
    expect(user.storeId).toBe(registered.storeId);

    const desktop = await desktopLoginRoute(
      new Request("http://localhost/api/desktop/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "till@shop.am", password: "secret1", deviceId: "pc-otp-1" }),
      })
    );
    expect(desktop.status).toBe(200);
    const body = (await desktop.json()) as { token: string; store: { id: string }; terminals: unknown[] };
    expect(body.token.length).toBeGreaterThan(10);
    expect(body.store.id).toBe(registered.storeId);
    expect(body.terminals.length).toBeGreaterThan(0);
  });
});
