import { HDM_OP } from "./constants.js";
import { HdmPayloadValidationError } from "./payload.js";

/** ՀԴՄ принимает период не длиннее двух месяцев (код 170). 59 дней не превышают его при любых месяцах. */
export const HDM_REPORT_MAX_RANGE_MS = 59 * 24 * 60 * 60 * 1000;

export interface HdmReportPeriod {
  /** Начало и конец периода: миллисекунды Unix. */
  from: number;
  to: number;
}

export interface BuildReportPayloadInput extends HdmReportPeriod {
  seq: number;
  reportType: 1 | 2;
  /**
   * Руководство КГД называет startDate/endDate просто «Integer». Остальные времена протокола в миллисекундах,
   * поэтому это основной вариант; секунды клиент пробует, если аппарат счёл короткий период слишком длинным (170).
   */
  dateUnit?: "ms" | "s";
}

export interface HdmReportPayload {
  seq: number;
  reportType: 1 | 2;
  startDate: number;
  endDate: number;
}

/**
 * X/Z-отчёт (Op 9). Обе даты обязательны: без них аппарат печатает период «00-01-00 — 00-01-00»
 * и «нет операций». Фильтры (отдел, кассир, вид оплаты) не отправляются: нужен отчёт по всей кассе.
 */
export function buildReportPayload(input: BuildReportPayloadInput): { op: typeof HDM_OP.REPORT; payload: HdmReportPayload } {
  if (!Number.isInteger(input.seq) || input.seq <= 0) {
    throw new HdmPayloadValidationError("seq must be a positive integer");
  }
  const { from, to } = input;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= from || to - from > HDM_REPORT_MAX_RANGE_MS) {
    throw new HdmPayloadValidationError("Report period must be positive and not longer than two months");
  }
  const unit = input.dateUnit === "s" ? 1000 : 1;
  return {
    op: HDM_OP.REPORT,
    payload: {
      seq: input.seq,
      reportType: input.reportType,
      startDate: Math.floor(from / unit),
      endDate: Math.floor(to / unit),
    },
  };
}
