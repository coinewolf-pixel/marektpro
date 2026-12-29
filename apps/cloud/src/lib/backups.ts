import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

/** Копия делается раз в сутки; двое суток без новой значат, что что-то сломалось. */
export const BACKUP_STALE_MS = 2 * 86_400_000;
/** Имена от `nexorum marketpro-backup` (наш сервер, копия зашифрована) и от `deploy/backup.sh` (отдельная установка). */
const NAME = /^marketpro-(\d{4}-\d\d-\d\d_\d{4}\.dump\.enc|\d{8}-\d{4}\.dump)$/;

export interface BackupStatus {
  /** На сервере без копий `null`: владельцу платформы об этом говорит обзор админки. */
  last: { name: string; at: string; bytes: number; encrypted: boolean } | null;
  stale: boolean;
}

/** Готовые копии базы из `BACKUP_DIR`. Делает их сервер, сайт только читает. */
export async function backupStatus(now = Date.now()): Promise<BackupStatus> {
  const dir = process.env.BACKUP_DIR;
  const names = dir ? await readdir(dir).catch(() => []) : [];
  const files = await Promise.all(names.filter((name) => NAME.test(name)).map(async (name) => ({ name, info: await stat(path.join(dir!, name)) })));
  const newest = files.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)[0];
  if (!newest) return { last: null, stale: true };
  return { last: { name: newest.name, at: newest.info.mtime.toISOString(), bytes: newest.info.size, encrypted: newest.name.endsWith(".enc") }, stale: now - newest.info.mtimeMs > BACKUP_STALE_MS };
}

/** Последняя копия целиком: её хранят и вне сервера, на случай если пропадёт он сам. */
export async function backupDownload(): Promise<Response | null> {
  const { last } = await backupStatus();
  if (!last) return null;
  return new Response(Readable.toWeb(createReadStream(path.join(process.env.BACKUP_DIR!, last.name))) as ReadableStream, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(last.bytes),
      "content-disposition": `attachment; filename="${last.name}"`,
      "cache-control": "no-store",
    },
  });
}
