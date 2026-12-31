import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, truncateSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * Программы и открытая база штрихкодов лежат рядом с сайтом. Репозиторий закрыт, поэтому раздавать их с GitHub нельзя,
 * а кассам и не нужно знать, где они собираются.
 */

/** Что какая сборка может положить. Порядок важен: описание версии появляется последним, когда сам файл уже на месте. */
const BUILDS: Record<string, readonly string[]> = {
  "build-windows.yml": ["MarketPro-POS-Setup.exe", "MarketPro-POS-Setup.exe.blockmap", "latest.yml", "MarketPro-Accountant-Setup.exe", "MarketPro-Accountant-Setup.exe.blockmap", "accountant.yml"],
  "build-android.yml": ["MarketPro-POS.apk", "latest-android.json"],
  "barcodes.yml": ["barcodes.db.gz", "barcodes-sources.json", "barcodes.json"],
};
export const PUBLIC_DATA = ["barcodes.json", "barcodes-sources.json", "barcodes.db.gz"] as const;

const MAX_BYTES = 600_000_000;
/** Столько места на диске остаётся базе магазинов. */
const KEEP_FREE_BYTES = 2_000_000_000;
const DAY = 86_400_000;

export class ReleaseError extends Error {}

const root = () => path.join(process.env.STORAGE_DIR || path.join(process.cwd(), ".storage"), "releases");
const incoming = (runId: string) => path.join(root(), `.incoming-${runId}`);

/** Готовый файл, если он уже лежит на сервере. */
export function releaseFile(name: string): { path: string; size: number; at: Date } | null {
  if (!Object.values(BUILDS).some((files) => files.includes(name))) return null;
  const file = path.join(root(), name);
  const stat = statSync(file, { throwIfNoEntry: false });
  return stat?.isFile() ? { path: file, size: stat.size, at: stat.mtime } : null;
}

function allowed(workflow: string, name: string): void {
  if (!BUILDS[workflow]?.includes(name)) throw new ReleaseError(`${workflow} may not publish ${name}`);
}

/**
 * Кусок файла. Большой файл приходит частями: Cloudflare не пропускает запрос больше 100 МБ.
 * Повтор после обрыва начинается с того же места, недописанное отрезается.
 */
export async function putPart(run: { workflow: string; runId: string }, name: string, offset: number, body: ReadableStream<Uint8Array>): Promise<number> {
  allowed(run.workflow, name);
  const folder = incoming(run.runId);
  mkdirSync(folder, { recursive: true });
  for (const old of readdirSync(root())) {
    const dir = path.join(root(), old);
    if (old.startsWith(".incoming-") && Date.now() - statSync(dir).mtimeMs > DAY) rmSync(dir, { recursive: true, force: true });
  }
  const file = path.join(folder, name);
  const have = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > have) throw new ReleaseError(`offset ${offset}, have ${have}`);
  const disk = statfsSync(folder);
  if (disk.bavail * disk.bsize < KEEP_FREE_BYTES) throw new ReleaseError("not enough disk space");
  if (have > offset) truncateSync(file, offset);
  let size = offset;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > MAX_BYTES ? new ReleaseError("file is too big") : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), limit, createWriteStream(file, { flags: offset === 0 ? "w" : "a" }));
  return size;
}

async function digest(file: string, algorithm: "sha256" | "sha512", encoding: "hex" | "base64"): Promise<string> {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest(encoding);
}

/** Проверяет всё, что прислала сборка, и заменяет прошлую версию целиком. Не сошлось хоть что-то: остаётся прошлая. */
export async function publishRelease(run: { workflow: string; runId: string }, sums: Record<string, string>): Promise<string[]> {
  const folder = incoming(run.runId);
  const names = (BUILDS[run.workflow] ?? []).filter((name) => name in sums);
  for (const name of Object.keys(sums)) allowed(run.workflow, name);
  if (names.length === 0) throw new ReleaseError("nothing to publish");
  try {
    for (const name of names) {
      const file = path.join(folder, name);
      if (!existsSync(file)) throw new ReleaseError(`${name} was not uploaded`);
      if ((await digest(file, "sha256", "hex")) !== sums[name]) throw new ReleaseError(`${name} is damaged`);
      if (name.endsWith(".yml")) await matchesInstaller(folder, name);
    }
    for (const name of names) renameSync(path.join(folder, name), path.join(root(), name));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return names;
}

/** Описание версии должно говорить именно об этом установщике, иначе кассы скачают его и отвергнут. */
async function matchesInstaller(folder: string, yml: string): Promise<void> {
  const text = readFileSync(path.join(folder, yml), "utf8");
  const [, installer = ""] = /^path: (.+)$/m.exec(text) ?? [];
  const [, sha512 = ""] = /^sha512: (.+)$/m.exec(text) ?? [];
  const file = path.join(folder, path.basename(installer.trim()));
  if (!installer || !existsSync(file)) throw new ReleaseError(`${yml}: no installer`);
  if ((await digest(file, "sha512", "base64")) !== sha512.trim()) throw new ReleaseError(`${yml}: another installer`);
}

const TYPES: Record<string, string> = { ".apk": "application/vnd.android.package-archive", ".json": "application/json; charset=utf-8", ".yml": "text/yaml; charset=utf-8", ".gz": "application/gzip" };

/** Отдаёт файл, целиком или частью: прерванная загрузка продолжается с того же места. */
export function sendRelease(request: Request, name: string, extra: Record<string, string> = {}): Response | null {
  const file = releaseFile(name);
  if (!file) return null;
  const etag = `"${file.size.toString(36)}-${file.at.getTime().toString(36)}"`;
  // Cloudflare хранит .exe и .gz у себя часами: касса получила бы вчерашний файл к сегодняшнему описанию, и целиком вместо недостающих частей
  const headers: Record<string, string> = { "content-type": TYPES[path.extname(name)] ?? "application/octet-stream", "accept-ranges": "bytes", "cache-control": "private, no-cache", etag, "last-modified": file.at.toUTCString(), ...extra };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0;
  let end = file.size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, file.size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
    status = 206;
    headers["content-range"] = `bytes ${start}-${end}/${file.size}`;
  }
  headers["content-length"] = String(end - start + 1);
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream, { status, headers });
}
