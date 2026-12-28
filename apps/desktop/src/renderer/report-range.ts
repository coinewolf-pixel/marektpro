export type ReportRange = "shift" | "today" | "yesterday" | "week" | "month" | "own";

const DAY = 24 * 60 * 60 * 1000;

/** «2026-12-28» из поля даты: начало этого дня по часам магазина. */
function dayStart(value: string): number | null {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d).getTime();
}

/**
 * Период X-отчёта. undefined = текущая смена (границы знает касса), null = даты ещё не выбраны.
 * Последний день входит целиком.
 */
export function periodOf(range: ReportRange, from = "", to = "", now = new Date()): { from: number; to: number } | undefined | null {
  if (range === "shift") return undefined;
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days).getTime();
  const end = at(1) - 1;
  if (range === "today") return { from: at(0), to: end };
  if (range === "yesterday") return { from: at(-1), to: at(0) - 1 };
  if (range === "week") return { from: at(-6), to: end };
  if (range === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), to: end };
  const start = dayStart(from);
  const last = dayStart(to);
  if (start === null || last === null || last < start) return null;
  const lastDay = new Date(last);
  const until = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1).getTime() - 1;
  return until - start <= 59 * DAY ? { from: start, to: until } : null;
}
