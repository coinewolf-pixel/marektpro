import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { shared } from "./shared-state";

/**
 * Ошибки самого сайта. Человек видит только номер, а причина раньше оставалась в журнале сервера, куда никто не смотрит.
 * Пишем в файл, а не в базу: чаще всего ошибка как раз в том, что база не ответила.
 */
export interface SiteError {
  at: string;
  path: string;
  message: string;
  digest: string;
  count: number;
}

const KEPT = 100;
const SAME_MS = 10 * 60_000;
const memory = shared("site-errors", () => ({ rows: null as SiteError[] | null }));

const file = (): string | null => (process.env.STORAGE_DIR ? path.join(process.env.STORAGE_DIR, "site-errors.jsonl") : null);

function rows(): SiteError[] {
  if (memory.rows) return memory.rows;
  const from = file();
  let saved: SiteError[] = [];
  try {
    if (from) saved = readFileSync(from, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as SiteError);
  } catch {
    // файла ещё нет или он испорчен: начинаем заново
  }
  return (memory.rows = saved.slice(-KEPT));
}

/** Одна и та же ошибка на том же адресе за десять минут это одна строка со счётчиком, а не сотня. */
export function noteSiteError(error: unknown, url: string, at = new Date()): void {
  const list = rows();
  const { message = String(error), digest = "" } = (error ?? {}) as { message?: string; digest?: string };
  // в адресе после «?» бывают коды и почта: они в журнал не попадают
  const row: SiteError = { at: at.toISOString(), path: url.split("?")[0]!.slice(0, 200), message: message.trim().slice(0, 1_000), digest: String(digest), count: 1 };
  const same = list.find((r) => r.path === row.path && r.message === row.message && at.getTime() - Date.parse(r.at) < SAME_MS);
  if (same) {
    same.count += 1;
    return;
  }
  list.push(row);
  list.splice(0, Math.max(0, list.length - KEPT));
  const to = file();
  if (!to) return;
  try {
    if ((statSync(to, { throwIfNoEntry: false })?.size ?? 0) > 500_000) writeFileSync(to, list.map((r) => `${JSON.stringify(r)}\n`).join(""));
    else appendFileSync(to, `${JSON.stringify(row)}\n`);
  } catch {
    // диск недоступен: запись останется в памяти до перезапуска
  }
}

export const siteErrors = (): SiteError[] => [...rows()].reverse();

export function resetSiteErrorsForTests(): void {
  memory.rows = null;
}
