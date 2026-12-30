import { DomainError } from "./domain";
import { shared } from "./shared-state";

/**
 * Простой ограничитель попыток в памяти процесса (MarketPro Cloud работает одним экземпляром).
 * Защищает вход по паролю, коды из писем и вход администратора от перебора.
 */
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = shared("rate-limit", () => new Map<string, Bucket>());
const MAX_BUCKETS = 50_000;

export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function sweep(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
  if (buckets.size >= MAX_BUCKETS) buckets.clear();
}

export function rateLimitError(): DomainError {
  return new DomainError(
    "rate_limited",
    429,
    "Չափազանց շատ փորձեր։ Փորձեք մի փոքր ուշ։",
    "Слишком много попыток. Попробуйте чуть позже."
  );
}

/** Считает попытку; при превышении лимита бросает DomainError("rate_limited", 429). */
export function rateLimit(key: string, max: number, windowMs: number, now = Date.now()): void {
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > max) throw rateLimitError();
}

/** Проверяет лимит, не считая новую попытку (для счётчика неудач). */
export function rateLimitPeek(key: string, max: number, now = Date.now()): void {
  const bucket = buckets.get(key);
  if (bucket && bucket.resetAt > now && bucket.count >= max) throw rateLimitError();
}

/** Записывает неудачную попытку. */
export function rateLimitFail(key: string, windowMs: number, now = Date.now()): number {
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return 1;
  }
  bucket.count += 1;
  return bucket.count;
}

export function rateLimitClear(key: string): void {
  buckets.delete(key);
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}
