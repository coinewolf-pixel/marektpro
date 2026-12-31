import { sendRelease } from "./release-store";
import { DEFAULT_WINDOWS_INSTALLER_URL } from "./windows-download";

/** Файлы, которые касса и программа бухгалтера могут запросить для автообновления. Любое другое имя отклоняется. */
export const UPDATE_FILES = ["latest.yml", "MarketPro-POS-Setup.exe", "MarketPro-POS-Setup.exe.blockmap", "latest-android.json", "MarketPro-POS.apk", "accountant.yml", "MarketPro-Accountant-Setup.exe", "MarketPro-Accountant-Setup.exe.blockmap"] as const;

export function updateUpstreamUrl(file: string, env: Record<string, string | undefined> = process.env): string | null {
  if (!(UPDATE_FILES as readonly string[]).includes(file)) return null;
  let base = env.WINDOWS_UPDATE_BASE_URL?.trim();
  if (!base) {
    const installer = env.WINDOWS_INSTALLER_URL?.trim() || DEFAULT_WINDOWS_INSTALLER_URL;
    if (installer) base = installer.slice(0, installer.lastIndexOf("/"));
  }
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/${file}`;
}

export async function handleUpdateFeed(request: Request, file: string): Promise<Response> {
  const upstreamUrl = updateUpstreamUrl(file);
  // private: иначе Cloudflare держит установщик у себя и отдаёт его целиком, а не только изменившиеся части
  const cache = file.startsWith("latest") || file.endsWith(".yml") ? "no-store" : "private, no-cache";
  // версию положила на сервер сама сборка; GitHub остаётся запасным, пока репозиторий открыт
  const here = upstreamUrl ? sendRelease(request, file, { "cache-control": cache }) : null;
  if (here) return here;
  if (!upstreamUrl) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) headers.range = range;
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, { method: "GET", headers, redirect: "follow" });
  } catch {
    return new Response("Update source unavailable", { status: 502 });
  }
  if (!(upstream.status === 200 || upstream.status === 206) || !upstream.body) {
    return new Response("Not found", { status: 404 });
  }
  const out = new Headers();
  for (const name of ["content-length", "content-range", "accept-ranges", "content-type"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  // по этому типу телефон понимает, что файл нужно установить, а не показать
  if (file.endsWith(".apk")) out.set("content-type", "application/vnd.android.package-archive");
  out.set("Cache-Control", cache);
  if (request.method.toUpperCase() === "HEAD") {
    await upstream.body.cancel().catch(() => undefined);
    return new Response(null, { status: upstream.status, headers: out });
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
