import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextRetry } from "../page-retry";
import { noteSiteError, resetSiteErrorsForTests, siteErrors } from "../site-errors";

let dir = "";
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-errors-"));
  process.env.STORAGE_DIR = dir;
  resetSiteErrorsForTests();
});
afterEach(() => {
  delete process.env.STORAGE_DIR;
  resetSiteErrorsForTests();
});

describe("journal of site errors", () => {
  const down = Object.assign(new Error("Can't reach database server"), { digest: "4238608540" });

  it("keeps the reason behind the number the person saw, also after a restart", () => {
    noteSiteError(down, "/app?token=secret");
    noteSiteError(down, "/app");
    noteSiteError(new Error("other"), "/login");
    expect(siteErrors()).toMatchObject([{ path: "/login", message: "other", count: 1 }, { path: "/app", message: "Can't reach database server", digest: "4238608540", count: 2 }]);
    resetSiteErrorsForTests();
    expect(siteErrors().map((row) => row.path)).toEqual(["/login", "/app"]);
    expect(fs.readFileSync(path.join(dir, "site-errors.jsonl"), "utf8")).not.toContain("secret");
  });

  it("does not grow without end and survives a broken file", () => {
    fs.writeFileSync(path.join(dir, "site-errors.jsonl"), "{broken");
    for (let i = 0; i < 150; i += 1) noteSiteError(new Error(`e${i}`), "/x");
    expect(siteErrors()).toHaveLength(100);
    expect(siteErrors()[0]!.message).toBe("e149");
  });
});

describe("a page that did not open", () => {
  const store = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  };

  it("tries again by itself while the site restarts, and gives up after three minutes", () => {
    const s = store();
    let now = 0;
    const delays: Array<number | null> = [];
    for (;;) {
      const delay = nextRetry(s, "/app", true, now);
      delays.push(delay);
      if (delay === null) break;
      now += delay + 500;
    }
    expect(delays.slice(0, 4)).toEqual([2000, 3000, 5000, 5000]);
    expect(now).toBeGreaterThan(180_000);
    expect(now).toBeLessThan(190_000);
    // через минуту покоя это уже новая ошибка
    expect(nextRetry(s, "/app", true, now + 120_000)).toBe(2000);
  });

  it("reloads once for an error in the browser and never without memory", () => {
    const s = store();
    expect([nextRetry(s, "/app", false, 0), nextRetry(s, "/app", false, 3000)]).toEqual([2000, null]);
    const closed = { getItem: () => null, setItem: () => { throw new Error("denied"); } };
    expect(nextRetry(closed, "/app", true, 0)).toBeNull();
  });
});
