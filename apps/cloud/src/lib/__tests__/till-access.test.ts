import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "../../app/api/sync/pull/route";
import { runBillingCycle, saveBillingAuto } from "../billing-auto";
import { getStore, listInvoices, markInvoicePaid, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { mutateDb } from "../persistence";
import { resetPlatformSettingsForTests } from "../platform-settings";
import { emptyDatabase } from "../types";

const DAY = 86_400_000;
let seq = 0;
async function shop(days: number) {
  const n = ++seq;
  const made = await registerStore({
    storeName: `Shop ${n}`, ownerName: "Owner", phone: `0966${String(n).padStart(5, "0")}`, email: `t${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(50000000 + n),
  });
  await mutateDb((db) => {
    const sub = db.subscriptions.find((s) => s.organizationId === made.organizationId)!;
    sub.status = "active";
    sub.currentPeriodEnd = new Date(Date.now() + days * DAY).toISOString();
  });
  return { ...made, token: (await getStore(made.storeId))!.syncToken };
}
const probe = async (token: string) => {
  const res = await GET(new Request("https://shop.test/api/sync/pull?probe=1", { headers: { authorization: `Bearer ${token}` } }));
  return { status: res.status, ...((await res.json()) as { access?: { state: string; billNo: string; closesAt: string | null } | null; error?: string }) };
};

beforeEach(async () => {
  await resetFileStoreForTestsAsync(emptyDatabase());
  await resetPlatformSettingsForTests();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

it("tells the till nothing until the owner has switched billing on, and nothing to those who have paid", async () => {
  const late = await shop(-1);
  expect((await probe(late.token)).access).toBeNull();
  await saveBillingAuto({ enabled: true });
  expect((await probe((await shop(20)).token)).access).toBeNull();
});

it("warns before the end with the number to pay, then refuses, and opens after the payment", async () => {
  await saveBillingAuto({ enabled: true });
  const { token, organizationId } = await shop(2);
  await runBillingCycle();
  const [invoice] = await listInvoices(organizationId);
  // закрытие ещё не включено: обещать его касса не должна
  expect((await probe(token)).access).toMatchObject({ state: "soon", billNo: invoice!.billNo, closesAt: null });
  await saveBillingAuto({ suspend: true });
  const { access } = await probe(token);
  expect(Date.parse(access!.closesAt!) - Date.now()).toBeGreaterThan(4.9 * DAY);

  await runBillingCycle(Date.now() + 5.1 * DAY);
  expect(await probe(token)).toMatchObject({ status: 403, error: "store_suspended" });
  await markInvoicePaid(invoice!.billNo, null);
  expect(await probe(token)).toMatchObject({ status: 200, access: null });
});
