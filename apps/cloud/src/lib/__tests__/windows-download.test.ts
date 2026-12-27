import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, HEAD } from "../../app/api/download/windows/route";
import { SESSION_COOKIE, signSession } from "../session";
import {
  WINDOWS_INSTALLER_FILENAME,
  WINDOWS_INSTALLER_MISSING_ERROR,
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

function authenticatedRequest(method: "GET" | "HEAD" = "GET"): Request {
  return new Request("http://localhost/api/download/windows", {
    method,
    headers: { cookie: sessionCookie() },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  it("returns 503 when no local installer exists and the download source is unreachable", async () => {
    process.env.WINDOWS_INSTALLER_PATH = path.join(tmpdir(), "missing-MarketPro-POS-Setup.exe");
    process.env.WINDOWS_INSTALLER_URL = "http://127.0.0.1:1/MarketPro-POS-Setup.exe";

    const res = await GET(authenticatedRequest());
    expect(res.status).toBe(503);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.json()).toEqual({ error: WINDOWS_INSTALLER_MISSING_ERROR });
  });

  it("streams the local installer with an attachment header when the file is present", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mp-win-"));
    const file = path.join(dir, WINDOWS_INSTALLER_FILENAME);
    const bytes = "MZ-fake-installer";
    writeFileSync(file, bytes);
    process.env.WINDOWS_INSTALLER_PATH = file;
    delete process.env.WINDOWS_INSTALLER_URL;

    const headRes = await HEAD(authenticatedRequest("HEAD"));
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("location")).toBeNull();
    expect(headRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(headRes.headers.get("content-disposition")).toBe(
      `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`
    );
    expect(headRes.headers.get("content-length")).toBe(String(Buffer.byteLength(bytes)));
    expect(headRes.headers.get("cache-control")).toBe("private, no-store");
    expect(headRes.headers.get("x-installer-source")).toBe("server-local");
    expect(await headRes.text()).toBe("");

    const res = await GET(authenticatedRequest());
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`
    );
    expect(res.headers.get("x-installer-source")).toBe("server-local");
    expect(await res.text()).toBe(bytes);
  });

  it("proxy-streams WINDOWS_INSTALLER_URL through the server without redirecting to GitHub", async () => {
    process.env.WINDOWS_INSTALLER_PATH = path.join(tmpdir(), "missing-MarketPro-POS-Setup.exe");
    process.env.WINDOWS_INSTALLER_URL =
      "https://github.com/coinewolf-pixel/marektpro/releases/latest/download/MarketPro-POS-Setup.exe";
    const bytes = "MZ-proxied-installer";
    const fetchMock = vi.fn(async () => {
      return new Response(bytes, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": String(bytes.length) },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await GET(authenticatedRequest());
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`
    );
    expect(res.headers.get("x-installer-source")).toBe("server-proxy");
    expect(await res.text()).toBe(bytes);
  });
});
