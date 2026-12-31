import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { jsonError, requireSession } from "./rbac-http";
import { releaseFile } from "./release-store";

export const WINDOWS_INSTALLER_FILENAME = "MarketPro-POS-Setup.exe";
export const WINDOWS_INSTALLER_CONTENT_TYPE = "application/octet-stream";
export const DEFAULT_WINDOWS_INSTALLER_PATH = `/app/downloads/${WINDOWS_INSTALLER_FILENAME}`;
export const WINDOWS_INSTALLER_MISSING_ERROR = "Windows installer is not uploaded to server yet";

export function resolveWindowsInstallerPath(
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const candidates = [
    env.WINDOWS_INSTALLER_PATH,
    releaseFile(WINDOWS_INSTALLER_FILENAME)?.path,
    DEFAULT_WINDOWS_INSTALLER_PATH,
    path.join(cwd, "downloads", WINDOWS_INSTALLER_FILENAME),
    path.join(cwd, "public", "downloads", WINDOWS_INSTALLER_FILENAME),
    path.join(cwd, "apps", "cloud", "public", "downloads", WINDOWS_INSTALLER_FILENAME),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    } catch {
      // Ignore unreadable candidate paths and keep searching.
    }
  }
  return null;
}

/** Если адрес не задан в настройках сервера, установщик берётся из последнего релиза проекта на GitHub. */
export const DEFAULT_WINDOWS_INSTALLER_URL =
  "https://github.com/coinewolf-pixel/marektpro/releases/latest/download/MarketPro-POS-Setup.exe";

export function windowsInstallerProxyUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.WINDOWS_INSTALLER_URL?.trim();
  return url ? url : DEFAULT_WINDOWS_INSTALLER_URL;
}

function installerHeaders(source: "server-local" | "server-proxy", size?: number): Headers {
  const headers = new Headers({
    "Content-Type": WINDOWS_INSTALLER_CONTENT_TYPE,
    "Content-Disposition": `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`,
    "Cache-Control": "private, no-store",
    "X-Installer-Source": source,
  });
  if (size !== undefined) headers.set("Content-Length", String(size));
  return headers;
}

function missingInstallerResponse(): Response {
  return jsonError(WINDOWS_INSTALLER_MISSING_ERROR, 503);
}

async function proxyWindowsInstaller(request: Request, url: string): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetch(url, { method: "GET", redirect: "follow" });
  } catch {
    return missingInstallerResponse();
  }
  if (!upstream.ok || !upstream.body) {
    return missingInstallerResponse();
  }

  const lengthHeader = upstream.headers.get("content-length");
  const size = lengthHeader && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : undefined;
  const headers = installerHeaders("server-proxy", size);

  if (request.method.toUpperCase() === "HEAD") {
    await upstream.body.cancel().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }

  return new Response(upstream.body, { status: 200, headers });
}

export async function handleWindowsDownload(request: Request): Promise<Response> {
  const session = requireSession(request);
  if (session instanceof Response) return session;

  const filePath = resolveWindowsInstallerPath();
  if (filePath) {
    const size = statSync(filePath).size;
    const headers = installerHeaders("server-local", size);
    if (request.method.toUpperCase() === "HEAD") {
      return new Response(null, { status: 200, headers });
    }
    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
    return new Response(stream, { status: 200, headers });
  }

  const proxyUrl = windowsInstallerProxyUrl();
  if (proxyUrl) {
    return proxyWindowsInstaller(request, proxyUrl);
  }

  return missingInstallerResponse();
}
