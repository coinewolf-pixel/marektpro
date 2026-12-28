import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { problemText } from "@marketpro/hdm-protocol";
import { ingestSyncEvents, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { tillProblems } from "../till-problems";
import { emptyDatabase } from "../types";

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
});

it("shows a shop its own till problems and the platform owner all of them", async () => {
  const shop = async (n: number) =>
    (await registerStore({ storeName: `S${n}`, ownerName: "O", phone: `09177000${n}`, email: `problems${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true })).storeId;
  const [a, b] = [await shop(1), await shop(2)];
  const send = (storeId: string, id: string, message: string, at: string) =>
    ingestSyncEvents(storeId, [
      { id, idempotencyKey: id, storeId, terminalId: "till-1", eventType: "TILL_PROBLEM", payload: { problemId: id, area: "sale", message, userName: "Անի", amountAmd: 331.65, at }, createdAt: at, status: "pending", attempts: 0, lastError: null } as never,
    ]);
  await send(a, "p1", "ՀԴՄ response code 145", "2026-12-28T10:00:00.000Z");
  await send(a, "p1", "ՀԴՄ response code 145", "2026-12-28T10:00:00.000Z");
  await send(b, "p2", "connect EHOSTUNREACH 192.168.1.5:1025", "2026-12-28T11:00:00.000Z");
  expect(await tillProblems(a)).toMatchObject([{ id: "p1", area: "sale", userName: "Անի", amountAmd: 331.65 }]);
  expect((await tillProblems()).map((row) => row.storeId)).toEqual([b, a]);
  expect(problemText("ru", (await tillProblems(a))[0]!.message)).toContain("бумага");
  expect(problemText("hy", (await tillProblems(b))[0]!.message)).toContain("ցանցում");
});
