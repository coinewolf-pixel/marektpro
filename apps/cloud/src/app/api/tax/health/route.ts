import { ok } from "@/lib/api";
import { taxReachable } from "@/lib/tax-client";

const KEEP_MS = 10 * 60_000;
let last: { at: number; answer: ReturnType<typeof taxReachable> } | null = null;

/** Видит ли наш сервер налоговую. Ничего о магазинах; налоговую спрашиваем не чаще раза в десять минут. */
export async function GET() {
  if (!last || Date.now() - last.at > KEEP_MS) last = { at: Date.now(), answer: taxReachable() };
  return ok(await last.answer);
}

export const dynamic = "force-dynamic";
