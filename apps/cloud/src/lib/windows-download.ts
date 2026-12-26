import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { requireSession } from "./rbac-http";

export const WINDOWS_INSTALLER_FILENAME = "MarketPro-POS-Setup.exe";
export const WINDOWS_INSTALLER_CONTENT_TYPE = "application/vnd.microsoft.portable-executable";
export const DEFAULT_WINDOWS_INSTALLER_URL =
  "https://github.com/coinewolf-pixel/marektpro/releases/latest/download/MarketPro-POS-Setup.exe";

export function resolveWindowsInstallerPath(
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const candidates = [
    env.WINDOWS_INSTALLER_PATH,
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

export function windowsInstallerRedirectUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.WINDOWS_INSTALLER_URL || DEFAULT_WINDOWS_INSTALLER_URL;
}

function installerHeaders(size?: number): Headers {
  const headers = new Headers({
    "Content-Type": WINDOWS_INSTALLER_CONTENT_TYPE,
    "Content-Disposition": `attachment; filename="${WINDOWS_INSTALLER_FILENAME}"`,
    "Cache-Control": "private, no-store",
  });
  if (size !== undefined) headers.set("Content-Length", String(size));
  return headers;
}

export async function handleWindowsDownload(request: Request): Promise<Response> {
  const session = requireSession(request);
  if (session instanceof Response) return session;

  const filePath = resolveWindowsInstallerPath();
  if (filePath) {
    const size = statSync(filePath).size;
    if (request.method.toUpperCase() === "HEAD") {
      return new Response(null, { status: 200, headers: installerHeaders(size) });
    }
    const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream;
    return new Response(stream, { status: 200, headers: installerHeaders(size) });
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: windowsInstallerRedirectUrl(),
      "Cache-Control": "private, no-store",
    },
  });
}
