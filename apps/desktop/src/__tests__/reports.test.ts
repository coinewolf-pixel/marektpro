import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { TcpHdmClient, buildResponseHeader, decrypt3Des, derivePasswordKey, encrypt3Des, parseRequestHeader } from "../devices/hdm-client";
import { customReportPeriod, shiftReportPeriod } from "../main/report-period";
import { periodOf } from "../renderer/report-range";
import { HDM_ERROR_CODES, hdmErrorCode, hdmErrorText } from "@marketpro/hdm-protocol";
import { deviceErrorText } from "../renderer/useDeviceAction";

const SESSION_KEY = Buffer.alloc(24, 7);
const servers: net.Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));

/** ՀԴՄ, которая запоминает, что пришло в запросе отчёта, и отвечает заданными кодами. */
async function device(codes: number[]) {
  const reports: Array<Record<string, unknown>> = [];
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 12) {
        const { op, length } = parseRequestHeader(buf.subarray(0, 12));
        if (buf.length < 12 + length) return;
        const body = buf.subarray(12, 12 + length);
        buf = buf.subarray(12 + length);
        const login = op === HDM_OP.LOGIN || op === HDM_OP.LIST;
        let code = 200;
        if (op === HDM_OP.REPORT) {
          reports.push(JSON.parse(decrypt3Des(body, SESSION_KEY).toString("utf8")));
          code = codes.shift() ?? 200;
        }
        const reply = encrypt3Des(Buffer.from(JSON.stringify(login ? { key: SESSION_KEY.toString("base64") } : {})), login ? derivePasswordKey("pw") : SESSION_KEY);
        socket.write(Buffer.concat([buildResponseHeader(code, code === 200 ? reply.length : 0), ...(code === 200 ? [reply] : [])]));
      }
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const client = new TcpHdmClient({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, password: "pw", cashierId: 3, cashierPin: "1", terminalConfig: { useExtPOS: false }, timeoutMs: 1000 });
  return { client, reports };
}

const period = { from: Date.UTC(2026, 11, 28, 5), to: Date.UTC(2026, 11, 28, 11) };

describe("X/Z report on the device", () => {
  it("sends both dates for X and Z", async () => {
    const { client, reports } = await device([]);
    await client.printReport(1, period);
    await client.printReport(2, period);
    client.close();
    expect(reports.map((r) => [r.reportType, r.startDate, r.endDate])).toEqual([[1, period.from, period.to], [2, period.from, period.to]]);
  });
  it("repeats in seconds once when the device calls a six-hour period longer than two months", async () => {
    const { client, reports } = await device([170]);
    await client.printReport(2, period);
    client.close();
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({ reportType: 2, startDate: period.from / 1000, endDate: period.to / 1000 });
  });
  it("does not repeat any other refusal, so no second report is printed", async () => {
    const { client, reports } = await device([145]);
    await expect(client.printReport(1, period)).rejects.toThrow("145");
    client.close();
    expect(reports).toHaveLength(1);
  });
});

describe("report period", () => {
  const now = Date.parse("2026-12-28T11:13:00Z");
  it("starts where the previous shift ended and ends now", () => {
    const p = shiftReportPeriod("2026-12-28T05:00:00Z", "2026-12-27T18:00:00Z", now);
    expect(p.from).toBe(Date.parse("2026-12-27T18:00:00Z"));
    expect(p.to).toBeGreaterThanOrEqual(now);
  });
  it("covers the very first shift and never exceeds two months", () => {
    expect(shiftReportPeriod("2026-12-28T05:00:00Z", null, now).from).toBeLessThanOrEqual(Date.parse("2026-12-28T05:00:00Z"));
    const long = shiftReportPeriod("2026-12-28T05:00:00Z", "2026-06-01T00:00:00Z", now);
    expect(long.to - long.from).toBeLessThanOrEqual(59 * 86_400_000);
    expect(long.from).toBeLessThan(Date.parse("2026-12-28T05:00:00Z"));
  });
  it("checks the dates chosen on the screen", () => {
    expect(customReportPeriod({ from: now - 1000, to: now + 86_400_000 }, now).to).toBeLessThan(now + 86_400_000);
    for (const bad of [null, {}, { from: now, to: now - 1 }, { from: 1, to: now }, { from: "x", to: now }]) expect(() => customReportPeriod(bad, now)).toThrow("REPORT_PERIOD");
  });
  it("turns the choice on the screen into whole days", () => {
    const at = new Date(2026, 11, 28, 15, 13);
    expect(periodOf("shift")).toBeUndefined();
    expect(periodOf("today", "", "", at)).toEqual({ from: new Date(2026, 11, 28).getTime(), to: new Date(2026, 11, 29).getTime() - 1 });
    expect(periodOf("yesterday", "", "", at)!.to).toBe(new Date(2026, 11, 28).getTime() - 1);
    expect(periodOf("own", "2026-12-01", "2026-12-03", at)).toEqual({ from: new Date(2026, 11, 1).getTime(), to: new Date(2026, 11, 4).getTime() - 1 });
    expect(periodOf("own", "2026-12-03", "2026-12-01", at)).toBeNull();
    expect(periodOf("own", "", "", at)).toBeNull();
    expect(periodOf("own", "2026-01-01", "2026-12-01", at)).toBeNull();
  });
});

describe("refusals of the device in words", () => {
  it("knows every code of the official table in both languages", () => {
    const official = [...range(101, 105), ...range(111, 113), 121, ...range(141, 145), ...range(151, 196), 400, 402, 403, 404, 500];
    expect(HDM_ERROR_CODES.sort((a, b) => a - b)).toEqual(official);
    for (const code of official) {
      expect(hdmErrorText("hy", code)).toMatch(/[Ա-ֆ]/);
      expect(hdmErrorText("ru", code)).toMatch(/[А-я]/);
      expect(hdmErrorText("ru", code)).toContain(String(code));
    }
  });
  it("finds the code in a device message and still says something for an unknown one", () => {
    expect(hdmErrorCode("Error: ՀԴՄ response code 145")).toBe(145);
    expect(hdmErrorCode("ՀԴՄ TCP timeout")).toBeNull();
    expect(deviceErrorText("ru", "Error invoking remote method 'shift:close': Error: ՀԴՄ response code 145")).toBe("В ՀԴՄ закончилась бумага. (код 145)");
    expect(hdmErrorText("ru", 999)).toContain("999");
  });
});
function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}
