import { createHmac, timingSafeEqual } from "node:crypto";
import { readAccountant } from "./accountants";
import { isTillToken } from "./domain";
import { knownOldProgram } from "./program-address";
import { requireSession } from "./rbac-http";
import { sessionSecret } from "./session";

/** Телефон качает установщик браузером, а там ни ключа, ни входа. Ссылка из программы действует недолго. */
const PASS_MS = 15 * 60_000;
const sign = (file: string, until: number) => createHmac("sha256", sessionSecret()).update(`program:${file}:${until}`).digest("base64url");

export function programPass(file: string, now = Date.now()): string {
  const until = now + PASS_MS;
  return `${until}.${sign(file, until)}`;
}

function goodPass(file: string, pass: string | null, now = Date.now()): boolean {
  const [until = "", given = ""] = (pass ?? "").split(".");
  if (!/^\d+$/.test(until) || Number(until) < now) return false;
  const [a, b] = [Buffer.from(given), Buffer.from(sign(file, Number(until)))];
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Программы получают только свои: касса по ключу магазина, вошедший в кабинет, бухгалтер.
 * Приостановленному магазину обновление тоже положено: касса дорабатывает смену, а исправления нужны всем.
 */
export async function mayHaveProgram(request: Request, file: string): Promise<boolean> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token && (await isTillToken(token))) return true;
  if (!(requireSession(request, { allowSuspended: true }) instanceof Response)) return true;
  if (await readAccountant(request)) return true;
  return goodPass(file, new URL(request.url).searchParams.get("pass")) || knownOldProgram(request);
}
