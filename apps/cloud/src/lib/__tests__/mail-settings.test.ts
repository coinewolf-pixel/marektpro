import { afterEach, beforeEach, expect, it, vi } from "vitest";

const smtp = vi.hoisted(() => ({ password: "box-secret", down: false, options: [] as Array<Record<string, any>>, sent: [] as Array<Record<string, any>> }));
vi.mock("nodemailer", () => ({
  createTransport: (options: Record<string, any>) => {
    smtp.options.push(options);
    const check = async () => {
      if (smtp.down) throw Object.assign(new Error("connect"), { code: "ESOCKET" });
      if (options.auth?.pass !== smtp.password) throw Object.assign(new Error("535"), { code: "EAUTH" });
    };
    return { verify: check, close: () => undefined, sendMail: async (message: Record<string, any>) => (await check(), void smtp.sent.push(message)) };
  },
}));

// в проде без базы сайт не запускается, а здесь проверяется только выбор ящика
vi.mock("../db-mode", () => {
  const prisma = process.env.MARKETPRO_TEST_PRISMA === "1";
  return { assertProductionDatabase: () => undefined, prismaEnabled: () => prisma, memoryStoreAllowed: () => !prisma };
});

import { GET, POST } from "../../app/api/admin/settings/route";
import { ADMIN_COOKIE, signAdminSession } from "../admin";
import { mailConfigured, sendMail } from "../mailer";
import { readSetting, resetPlatformSettingsForTests } from "../platform-settings";

const admin = (body?: unknown, cookie = `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`) =>
  new Request("https://shop.test/api/admin/settings", { method: body ? "POST" : "GET", headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const box = { action: "mail.save", host: "mail.shop.test", port: "465", user: "NoReply@shop.test", password: "box-secret" };
const errorOf = async (body: unknown) => ((await (await POST(admin(body))).json()) as { error?: string }).error;

beforeEach(async () => {
  await resetPlatformSettingsForTests();
  Object.assign(smtp, { down: false, options: [], sent: [] });
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
});
afterEach(() => vi.unstubAllEnvs());

it("connects a mailbox only after the mail server accepts it, and never shows the password", async () => {
  expect(await errorOf({ ...box, password: "wrong" })).toBe("mail_login");
  expect(await errorOf({ ...box, host: "http://x" })).toBe("mail_host");
  expect(await errorOf({ ...box, user: "noreply" })).toBe("mail_user");
  smtp.down = true;
  expect(await errorOf(box)).toBe("mail_connect");
  smtp.down = false;
  expect(await readSetting("mail")).toBeNull();

  const saved = await POST(admin(box));
  const text = await saved.text();
  expect(saved.status).toBe(200);
  expect(JSON.parse(text).mail).toEqual({ enabled: true, host: "mail.shop.test", port: 465, user: "noreply@shop.test", source: "admin" });
  expect(text + (await (await GET(admin())).text()) + JSON.stringify(await readSetting("mail"))).not.toContain("box-secret");

  await POST(admin({ action: "mail.test" }));
  expect(smtp.sent[0]).toMatchObject({ to: "boss@example.com", from: "MarketPro <noreply@shop.test>" });
  await POST(admin({ action: "mail.remove" }));
  expect(await readSetting("mail")).toBeNull();
});

it("asks for encryption on every port and prefers the mailbox over the old server file", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SESSION_SECRET", "test-secret");
  expect(await mailConfigured()).toBe(false);
  await expect(sendMail({ to: "a@b.am", subject: "s", text: "t" })).rejects.toThrow("mailer_not_configured");
  vi.stubEnv("SMTP_HOST", "old.shop.test");
  vi.stubEnv("SMTP_USER", "old@shop.test");
  vi.stubEnv("SMTP_PASS", "box-secret");
  await sendMail({ to: "a@b.am", subject: "s", text: "t" });
  expect(smtp.options.at(-1)).toMatchObject({ host: "old.shop.test", port: 587, secure: false, requireTLS: true });
  const cookie = `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`;
  await POST(admin(box, cookie));
  await sendMail({ to: "a@b.am", subject: "s", text: "t" });
  expect(smtp.options.at(-1)).toMatchObject({ host: "mail.shop.test", secure: true });
});

it("strangers cannot touch the mailbox", async () => {
  expect((await POST(admin(box, ""))).status).toBe(403);
});
