import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as loginRoute } from "../../app/api/auth/login/route";
import { POST as otpSendRoute } from "../../app/api/auth/otp/send/route";
import { POST as resetRoute } from "../../app/api/auth/password/reset/route";
import { POST as desktopLoginRoute } from "../../app/api/desktop/login/route";
import { resetFileStoreForTestsAsync } from "../file-store";
import { registerStore } from "../domain";
import { peekLastTestOtp, sendEmailOtp } from "../otp";
import { resetRateLimitsForTests } from "../rate-limit";
import { emptyDatabase } from "../types";

const OWNER = {
  storeName: "Reset Shop",
  ownerName: "Owner",
  email: "owner@reset.am",
  password: "old-secret",
  taxRegime: "turnover" as const,
  defaultDep: 1,
  consent: true,
  industries: ["grocery"],
};

function post(url: string, body: unknown, ip = "10.1.1.1") {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify(body),
  });
}

describe("password reset by email code", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    resetRateLimitsForTests();
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("sets a new password that works on the website and in the Windows app login", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "recovery");
    const code = peekLastTestOtp()!.code;
    const res = await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code, password: "new-secret" }));
    expect(res.status).toBe(200);

    const oldWeb = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: "old-secret" }));
    expect(oldWeb.status).toBe(401);
    const web = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: "new-secret" }));
    expect(web.status).toBe(200);
    const desktop = await desktopLoginRoute(post("http://localhost/api/desktop/login", { email: OWNER.email, password: "new-secret" }));
    expect(desktop.status).toBe(200);
  });

  it("a code can be used only once", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "recovery");
    const code = peekLastTestOtp()!.code;
    const first = await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code, password: "new-secret" }));
    expect(first.status).toBe(200);
    const second = await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code, password: "other-secret" }));
    expect(second.status).toBe(401);
  });

  it("rejects a wrong code, a weak password and unknown emails", async () => {
    await registerStore(OWNER);
    await sendEmailOtp(OWNER.email, "recovery");
    const code = peekLastTestOtp()!.code;
    const wrong = code === "123456" ? "654321" : "123456";
    expect((await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code: wrong, password: "new-secret" }))).status).toBe(401);
    expect((await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code, password: "123" }))).status).toBe(400);
    expect((await resetRoute(post("http://localhost/api/auth/password/reset", { email: "nobody@reset.am", code, password: "new-secret" }))).status).toBe(401);
    const stillOld = await loginRoute(post("http://localhost/api/auth/login", { email: OWNER.email, password: "old-secret" }));
    expect(stillOld.status).toBe(200);
  });

  it("recovery for an unknown address answers ok but sends no code and reveals nothing", async () => {
    const res = await otpSendRoute(post("http://localhost/api/auth/otp/send", { email: "nobody@reset.am", purpose: "recovery" }));
    expect(res.status).toBe(200);
    expect(peekLastTestOtp()?.email).not.toBe("nobody@reset.am");
  });

  it("an account created through Google (random password) can set a password and use the app", async () => {
    await registerStore({ ...OWNER, password: undefined, googleId: "g-77" });
    await sendEmailOtp(OWNER.email, "recovery");
    const code = peekLastTestOtp()!.code;
    await resetRoute(post("http://localhost/api/auth/password/reset", { email: OWNER.email, code, password: "from-google-1" }));
    const desktop = await desktopLoginRoute(post("http://localhost/api/desktop/login", { email: OWNER.email, password: "from-google-1" }));
    expect(desktop.status).toBe(200);
  });
});
