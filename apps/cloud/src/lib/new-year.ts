/**
 * Новогоднее оформление сайта. Включается само 20 декабря и убирается после 13 января по Еревану:
 * до полуночи поздравляем с наступающим, после неё уже с Новым годом.
 */
export interface NewYearSeason {
  phase: "eve" | "new";
  /** Год, который наступает или уже наступил. */
  year: number;
}

const YEREVAN_MS = 4 * 3_600_000;
const FIRST_DAY = 20;
const LAST_DAY = 13;

export function newYearSeason(now = Date.now()): NewYearSeason | null {
  const local = new Date(now + YEREVAN_MS);
  const [year, month, day] = [local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate()];
  if (month === 12 && day >= FIRST_DAY) return { phase: "eve", year: year + 1 };
  if (month === 1 && day <= LAST_DAY) return { phase: "new", year };
  return null;
}
