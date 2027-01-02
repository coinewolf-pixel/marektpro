import { readFileSync } from "node:fs";
import { mayHaveProgram, programPass } from "./program-access";
import { jsonError } from "./rbac-http";
import { releaseFile, sendRelease } from "./release-store";

/** Файлы, которые касса и программа бухгалтера могут запросить для автообновления. Любое другое имя отклоняется. */
export const UPDATE_FILES = ["latest.yml", "MarketPro-POS-Setup.exe", "MarketPro-POS-Setup.exe.blockmap", "latest-android.json", "MarketPro-POS.apk", "accountant.yml", "MarketPro-Accountant-Setup.exe", "MarketPro-Accountant-Setup.exe.blockmap"] as const;

export function updateUpstreamUrl(file: string, env: Record<string, string | undefined> = process.env): string | null {
  if (!(UPDATE_FILES as readonly string[]).includes(file)) return null;
  let base = env.WINDOWS_UPDATE_BASE_URL?.trim();
  if (!base) {
    const installer = env.WINDOWS_INSTALLER_URL?.trim();
    if (installer) base = installer.slice(0, installer.lastIndexOf("/"));
  }
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/${file}`;
}

/** Телефону вместе с номером версии даём ссылку, по которой её скачает браузер. */
function androidVersion(): Response | null {
  const file = releaseFile("latest-android.json");
  if (!file) return null;
  const { version } = JSON.parse(readFileSync(file.path, "utf8")) as { version: string };
  return Response.json({ version, apk: `MarketPro-POS.apk?pass=${programPass("MarketPro-POS.apk")}` }, { headers: { "cache-control": "no-store" } });
}

export async function handleUpdateFeed(request: Request, file: string): Promise<Response> {
  if (!(UPDATE_FILES as readonly string[]).includes(file)) return new Response("Not found", { status: 404 });
  if (!(await mayHaveProgram(request, file))) return jsonError("unauthorized", 401);
  const android = file === "latest-android.json" ? androidVersion() : null;
  if (android) return android;
  const upstreamUrl = updateUpstreamUrl(file);
  // private: иначе Cloudflare держит установщик у себя и отдаёт его целиком, а не только изменившиеся части
  const cache = file.startsWith("latest") || file.endsWith(".yml") ? "no-store" : "private, no-cache";
  // версию положила на сервер сама сборка; другой источник бывает, только если его вписали в настройки сервера
  const here = sendRelease(request, file, { "cache-control": cache });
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
