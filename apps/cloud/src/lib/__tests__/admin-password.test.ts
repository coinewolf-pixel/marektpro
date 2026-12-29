import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as login } from "../../app/api/admin/login/route";
import { POST as password } from "../../app/api/admin/password/route";
import { GET as stores } from "../../app/api/admin/stores/route";
import { POST as otpSend } from "../../app/api/auth/otp/send/route";
import { POST as otpVerify } from "../../app/api/auth/otp/verify/route";
import { POST as shopReset } from "../../app/api/auth/password/reset/route";
import { registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { peekLastTestOtp } from "../otp";
import { resetPlatformSettingsForTests } from "../platform-settings";
import { resetRateLimitsForTests } from "../rate-limit";
import { emptyDatabase } from "../types";

const BOSS = "boss@example.com";
const post = (body: object) => new Request("https://shop.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const enter = async (pass: string, email = BOSS) => {
  const res = await login(post({ email, password: pass }));
  return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
};
const see = async (cookie: string) => (await stores(new Request("https://shop.test/api/admin/stores", { headers: { cookie } }))).status;
const askCode = async (email = BOSS) => {
  expect((await password(post({ email }))).status).toBe(200);
  return peekLastTestOtp();
};

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  vi.stubEnv("SUPER_ADMIN_EMAILS", BOSS);
  vi.stubEnv("SUPER_ADMIN_PASSWORD", "from-server");
  resetRateLimitsForTests();
  await resetPlatformSettingsForTests();
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => vi.unstubAllEnvs());

it("changes the admin password by the code from the letter and closes earlier sessions", async () => {
  const before = await enter("from-server");
  expect(await see(before.cookie)).toBe(200);
  const code = (await askCode())!;
  expect(code).toMatchObject({ email: BOSS, purpose: "admin" });
  expect((await password(post({ email: BOSS, code: code.code, password: "short" }))).status).toBe(400);
  expect((await password(post({ email: BOSS, code: "000000" === code.code ? "111111" : "000000", password: "my-own-password" }))).status).toBe(401);
  expect((await password(post({ email: BOSS, code: code.code, password: "my-own-password" }))).status).toBe(200);

  expect(await see(before.cookie)).toBe(403);
  expect((await enter("from-server")).status).toBe(403);
  const after = await enter("my-own-password");
  expect(await see(after.cookie)).toBe(200);
  // код одноразовый
  expect((await password(post({ email: BOSS, code: code.code, password: "another-password" }))).status).toBe(401);
});

it("lets a new password from the server win again, so the owner can always get in", async () => {
  const { code } = (await askCode())!;
  await password(post({ email: BOSS, code, password: "my-own-password" }));
  const own = await enter("my-own-password");
  vi.stubEnv("SUPER_ADMIN_PASSWORD", "reset-on-server");
  expect((await enter("my-own-password")).status).toBe(403);
  expect(await see(own.cookie)).toBe(403);
  expect((await enter("reset-on-server")).status).toBe(200);
});

it("keeps the shop and the admin panel apart when both use one address", async () => {
  await registerStore({ storeName: "Shop", ownerName: "Owner", email: BOSS, password: "shop-secret", taxRegime: "turnover", defaultDep: 1, consent: true });
  const admin = (await askCode())!.code;
  expect((await otpVerify(post({ email: BOSS, code: admin, purpose: "admin" }))).status).toBe(400);
  expect((await shopReset(post({ email: BOSS, code: admin, password: "stolen-shop" }))).status).toBe(401);
  expect((await otpSend(post({ email: BOSS, purpose: "admin" }))).status).toBe(400);
  await otpSend(post({ email: BOSS, purpose: "recovery" }));
  const shop = peekLastTestOtp()!.code;
  if (shop !== admin) expect((await password(post({ email: BOSS, code: shop, password: "stolen-admin" }))).status).toBe(401);
});

it("answers a stranger the same way but sends nothing and changes nothing", async () => {
  await askCode();
  expect(await askCode("someone@else.am")).toMatchObject({ email: BOSS });
  expect((await password(post({ email: "someone@else.am", code: peekLastTestOtp()!.code, password: "my-own-password" }))).status).toBe(401);
  expect((await enter("from-server")).status).toBe(200);
});

it("waits for the admin check in every admin route", () => {
  const dir = path.join(__dirname, "../../app/api/admin");
  const open = ["login/route.ts", "logout/route.ts", "password/route.ts"];
  const routes = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith("route.ts") && !open.includes(f));
  expect(routes.length).toBeGreaterThan(10);
  for (const file of routes) {
    const text = readFileSync(path.join(dir, file), "utf8");
    const handlers = text.match(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g) ?? [];
    expect([file, text.match(/await adminFromRequest\(request\)/g)?.length]).toEqual([file, handlers.length]);
    expect(text.match(/adminFromRequest\(request\)/g)).toHaveLength(handlers.length);
  }
});
