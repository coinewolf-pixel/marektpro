import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAIM_TTL_MS,
  RESULT_TTL_MS,
  enqueueJob,
  finishJob,
  getJob,
  onlineTills,
  resetBridgeForTests,
  waitForJob,
  type TillPresence,
} from "../print-bridge";

const till: TillPresence = { storeId: "s1", branchId: "b1", terminalId: "t1", name: "Till", shiftOpen: true, hdmConfigured: true, version: "1" };
const sale = { lines: [], paymentMethod: "cash" as const, cashAmd: 0, expectedTotalAmd: 100, partnerTin: null };
const job = (id = "k1", storeId = "s1") => enqueueJob({ id, storeId, terminalId: "t1", kind: "sale", userId: "u1", payload: sale });

describe("browser till print bridge", () => {
  beforeEach(() => {
    resetBridgeForTests();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("hands the job to a waiting till at once and returns the fiscal result", async () => {
    const waiting = waitForJob(till, 25_000);
    expect(onlineTills("s1").map((t) => t.terminalId)).toEqual(["t1"]);
    job();
    expect((await waiting)?.id).toBe("k1");
    expect(getJob("s1", "k1")?.status).toBe("claimed");
    finishJob("s1", "t1", "k1", { ok: true, result: { fiscal: "123" } });
    expect(getJob("s1", "k1")).toMatchObject({ status: "done", result: { fiscal: "123" } });
  });

  it("never prints twice for the same key", async () => {
    const first = waitForJob(till, 25_000);
    job();
    await first;
    const second = waitForJob(till, 1_000);
    job();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(await second).toBeNull();
  });

  it("expires an unclaimed job so a late till does not print it", async () => {
    job();
    await vi.advanceTimersByTimeAsync(CLAIM_TTL_MS + 1_000);
    expect(getJob("s1", "k1")?.status).toBe("expired");
    const late = waitForJob(till, 1_000);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(await late).toBeNull();
  });

  it("reports an unknown result when the till took the job and went silent", async () => {
    const waiting = waitForJob(till, 25_000);
    job();
    await waiting;
    await vi.advanceTimersByTimeAsync(RESULT_TTL_MS + 1_000);
    expect(getJob("s1", "k1")?.status).toBe("unknown");
    // поздний ответ кассы всё же принимается
    finishJob("s1", "t1", "k1", { ok: true, result: { fiscal: "9" } });
    expect(getJob("s1", "k1")?.status).toBe("done");
  });

  it("isolates stores and tills", async () => {
    job();
    expect(getJob("other", "k1")).toBeNull();
    expect(finishJob("other", "t1", "k1", { ok: true })).toBeNull();
    expect(finishJob("s1", "t2", "k1", { ok: true })).toBeNull();
    expect(onlineTills("other")).toEqual([]);
  });

  it("marks the till offline after it disconnects", async () => {
    const abort = new AbortController();
    const waiting = waitForJob(till, 25_000, abort.signal);
    abort.abort();
    expect(await waiting).toBeNull();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(onlineTills("s1")).toEqual([]);
  });
});
