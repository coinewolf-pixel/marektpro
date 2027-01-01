/** Дни магазина по Еревану (UTC+4 весь год). День пишем как ГГГГ-ММ-ДД. */
const OFFSET_MS = 4 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

export interface Period {
  from: string;
  /** Последний день включительно. */
  to: string;
}

export const PERIODS = ["today", "yesterday", "week", "month", "lastMonth", "quarter", "year"] as const;
export type PeriodId = (typeof PERIODS)[number];

export function dayOf(at: number | string): string {
  return new Date((typeof at === "string" ? Date.parse(at) : at) + OFFSET_MS).toISOString().slice(0, 10);
}

export function dayStartIso(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - OFFSET_MS).toISOString();
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^20\d\d-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;
}

export function periodOf(id: PeriodId, now = Date.now()): Period {
  const today = dayOf(now);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const first = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
  switch (id) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case "week":
      return { from: addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)), to: today };
    case "month":
      return { from: first(year, month), to: today };
    case "lastMonth":
      return { from: first(year, month - 1), to: addDays(first(year, month), -1) };
    case "quarter":
      return { from: first(year, month - ((month - 1) % 3)), to: today };
    case "year":
      return { from: first(year, 1), to: today };
  }
}

/** Границы для базы: с начала первого дня до начала дня после последнего. */
export function periodBounds({ from, to }: Period): { fromIso: string; toIso: string } {
  return { fromIso: dayStartIso(from), toIso: dayStartIso(addDays(to, 1)) };
}

/** Больше года за раз не считаем: такой отчёт не прочитать, а базу он нагрузит у всех магазинов. */
const MAX_DAYS = 366;

export function readPeriod(url: URL): Period | null {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  return isDay(from) && isDay(to) && from <= to && addDays(from, MAX_DAYS) > to ? { from, to } : null;
}

/** Квартал пишем как 2027-1. Раньше 2025 года налог с оборота считался по другим ставкам. */
export const isQuarter = (value: unknown): value is string => typeof value === "string" && /^20(2[5-9]|[3-9]\d)-[1-4]$/.test(value);

export function quarterOf(day: string): string {
  return `${day.slice(0, 4)}-${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
}

export function shiftQuarter(quarter: string, by: number): string {
  const at = Number(quarter.slice(0, 4)) * 4 + Number(quarter.slice(5)) - 1 + by;
  return `${Math.floor(at / 4)}-${(at % 4) + 1}`;
}

export function quarterPeriod(quarter: string): Period {
  const start = (q: string) => `${q.slice(0, 4)}-${String(Number(q.slice(5)) * 3 - 2).padStart(2, "0")}-01`;
  return { from: start(quarter), to: addDays(start(shiftQuarter(quarter, 1)), -1) };
}
