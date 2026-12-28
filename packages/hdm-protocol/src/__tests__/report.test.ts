import { describe, expect, it } from "vitest";
import { HDM_OP, buildReportPayload, HDM_REPORT_MAX_RANGE_MS } from "../index.js";

const from = Date.UTC(2026, 11, 28, 5, 0, 0);
const to = Date.UTC(2026, 11, 28, 11, 13, 0);

describe("Op 9 X/Z report", () => {
  it("always carries the period: without it the device prints an empty report", () => {
    expect(buildReportPayload({ seq: 3, reportType: 1, from, to })).toEqual({
      op: HDM_OP.REPORT,
      payload: { seq: 3, reportType: 1, startDate: from, endDate: to },
    });
    expect(buildReportPayload({ seq: 4, reportType: 2, from, to }).payload.reportType).toBe(2);
  });
  it("can write the period in seconds for devices that count it so", () => {
    expect(buildReportPayload({ seq: 3, reportType: 1, from, to: to + 999, dateUnit: "s" }).payload).toMatchObject({ startDate: from / 1000, endDate: to / 1000 });
  });
  it("sends no filters: more than one is error 169, and the shop needs the whole till", () => {
    expect(Object.keys(buildReportPayload({ seq: 3, reportType: 1, from, to }).payload)).toEqual(["seq", "reportType", "startDate", "endDate"]);
  });
  it("refuses an empty, reversed or too long period before the device is touched", () => {
    for (const [a, b] of [[to, from], [from, from], [Number.NaN, to], [0, to], [from, from + HDM_REPORT_MAX_RANGE_MS + 1]] as const) {
      expect(() => buildReportPayload({ seq: 1, reportType: 1, from: a, to: b })).toThrow(/report period/i);
    }
  });
});
