import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GET, HEAD } from "../../app/api/download/windows/route";
import { SESSION_COOKIE, signSession } from "../session";
import {
  DEFAULT_WINDOWS_INSTALLER_URL,
  WINDOWS_INSTALLER_FILENAME,
} from "../windows-download";

const ORIGINAL_PATH = process.env.WINDOWS_INSTALLER_PATH;
const ORIGINAL_URL = process.env.WINDOWS_INSTALLER_URL;

function sessionCookie(): string {
  const token = signSession({
    userId: "u-owner",
    organizationId: "o1",
    storeId: "s1",
    role: "owner",
    name: "Owner",
    exp: Date.now() + 60_000,
  });
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
}

afterEach(() => {
  if (ORIGINAL_PATH === undefined) delete process.env.WINDOWS_INSTALLER_PATH;
  else process.env.WINDOWS_INSTALLER_PATH = ORIGINAL_PATH;
  if (ORIGINAL_URL === undefined) delete process.env.WINDOWS_INSTALLER_URL;
  else process.env.WINDOWS_INSTALLER_URL = ORIGINAL_URL;
});

describe("/api/download/windows", () => {
  it("rejects unauthenticated GET and HEAD with 401", async () => {
    const getRes = await GET(new Request("http://localhost/api/download/windows"));
    expect(getRes.status).toBe(401);
    expect(getRes.headers.get("location")).toBeNull();

    const headRes = await HEAD(new Request("http://localhost/api/download/windows", { method: "HEAD" }));
    expect(headRes.status).toBe(401);
  });

  it("redirects an authenticated request when no local installer exists", async () => {
    process.env.WINDOWS_INSTALLER_PATH = path.join(tmpdir(), "missing-MarketPro-POS-Setup.exe");
    delete process.env.WINDOWS_INSTALLER_URL;

    const res = await GET(
      new Request("http://localhost/api/download/windows", {
        headers: { cookie: sessionCookie() },
      })
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(DEFAULT_WINDOWS_INSTALLER_URL);
  });

  it("streams the local installer with an attachment header when the file is present", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mp-win-"));
    const file = path.join(dir, WINDOWS_INSTALLER_FILENAME);
    writeFileSync(file, "MZ-fake-installer");
    process.env.WINDOWS_INSTALLER_PATH = file;

    const res = await GET(
      new Request("http://localhost/api/download/windows", {
        headers: { cookie: sessionCookie() },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.microsoft.portable-executable");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`
    );
    expect(await res.text()).toBe("MZ-fake-installer");
  });
});
