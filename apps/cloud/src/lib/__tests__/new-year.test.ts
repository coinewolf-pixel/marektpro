import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as readSettings, POST as saveSettings } from "../../app/api/admin/settings/route";
import { ADMIN_COOKIE, signAdminSession } from "../admin";
import { newYearSeason } from "../new-year";
import { siteSeason } from "../new-year-store";
import { resetPlatformSettingsForTests } from "../platform-settings";

const at = (local: string) => newYearSeason(Date.parse(`${local}+04:00`));

describe("New Year look of the site", () => {
  beforeEach(async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
    await resetPlatformSettingsForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("changes the greeting at midnight in Yerevan and leaves after 13 January", () => {
    expect(at("2026-12-19T23:59:59")).toBeNull();
    expect(at("2026-12-28T12:00:00")).toEqual({ phase: "eve", year: 2027 });
    expect(at("2026-12-31T23:59:59")).toEqual({ phase: "eve", year: 2027 });
    expect(at("2027-01-01T00:00:00")).toEqual({ phase: "new", year: 2027 });
    expect(at("2027-01-13T23:59:59")).toEqual({ phase: "new", year: 2027 });
    expect(at("2027-01-14T00:00:00")).toBeNull();
    expect(at("2027-12-25T10:00:00")).toEqual({ phase: "eve", year: 2028 });
  });

  it("can be taken off by the platform owner only", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-01-05T12:00:00+04:00") });
    const call = (cookie: string, body: object) =>
      saveSettings(new Request("https://shop.test/api/admin/settings", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const boss = `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`;
    expect(await siteSeason()).toMatchObject({ phase: "new" });
    expect((await call("", { action: "newYear", newYear: false })).status).toBe(403);
    expect((await call(boss, { action: "newYear", newYear: false })).status).toBe(200);
    expect(await siteSeason()).toBeNull();
    const shown = (await (await readSettings(new Request("https://shop.test/api/admin/settings", { headers: { cookie: boss } }))).json()) as { newYear: boolean };
    expect(shown.newYear).toBe(false);
  });
});
