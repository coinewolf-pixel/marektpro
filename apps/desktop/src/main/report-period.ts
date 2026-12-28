import { HDM_REPORT_MAX_RANGE_MS, type HdmReportPeriod } from "@marketpro/hdm-protocol";

/** Часы компьютера и ՀԴՄ могут расходиться на минуты: последний чек не должен выпасть из отчёта. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

/**
 * Период X/Z-отчёта смены: от прошлого закрытия (или открытия этой смены) до текущего момента.
 * Продажи, сделанные на самом аппарате между сменами, тоже попадают в отчёт.
 */
export function shiftReportPeriod(openedAt: string | null, previousClosedAt: string | null, now = Date.now()): HdmReportPeriod {
  const previous = previousClosedAt ? Date.parse(previousClosedAt) : Number.NaN;
  const opened = openedAt ? Date.parse(openedAt) : Number.NaN;
  const to = now + CLOCK_SLACK_MS;
  const start = Number.isFinite(previous) ? previous : Number.isFinite(opened) ? opened - CLOCK_SLACK_MS : new Date(now).setHours(0, 0, 0, 0);
  return { from: Math.min(Math.max(start, to - HDM_REPORT_MAX_RANGE_MS), now), to };
}

/** Период, выбранный на экране (X-отчёт за день, неделю, свои даты). Конец не уходит дальше текущего момента. */
export function customReportPeriod(input: unknown, now = Date.now()): HdmReportPeriod {
  const { from, to } = (input ?? {}) as { from?: unknown; to?: unknown };
  const start = Number(from);
  const end = Math.min(Number(to), now + CLOCK_SLACK_MS);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start || end - start > HDM_REPORT_MAX_RANGE_MS) {
    throw new Error("REPORT_PERIOD");
  }
  return { from: start, to: end };
}
