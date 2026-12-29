import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { POST as pos } from "../../app/api/pos/route";
import { listStoreBranches, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { resetBridgeForTests, waitForJob } from "../print-bridge";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

const MARK = '0104850001000013215zZ"q;\u001d93Kx1=';

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
  resetBridgeForTests();
});
afterEach(() => resetBridgeForTests());

it("код маркировки из браузера доходит до кассы магазина без изменений, а испорченный не принимается", async () => {
  const store = await registerStore({ storeName: "Shop", ownerName: "Owner", email: "shop@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const product = await upsertProduct(store.storeId, { sku: "1", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", salePriceAmd: 520, barcodes: ["4850001000013"] });
  const branch = (await listStoreBranches(store.storeId))[0]!;
  const waiting = waitForJob({ storeId: store.storeId, branchId: branch.id, terminalId: "till-9", name: "Till", shiftOpen: true, hdmConfigured: true, version: "1" }, 5_000);
  const send = (marks: string[]) =>
    pos(
      new Request("http://t/api/pos", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `mp_session=${signSession({ userId: store.user.id, organizationId: store.organizationId, storeId: store.storeId, role: "owner", name: "x", exp: Date.now() + 60_000 } as never)}` },
        body: JSON.stringify({ action: "sale", terminalId: "till-9", branchId: branch.id, paymentMethod: "cash", idempotencyKey: `k-${marks[0]!.length}`, lines: [{ productId: product.id, qty: 1, discountPct: 0, marks }] }),
      })
    );
  const refused = await send(["4850001000013"]);
  expect([refused.status, await refused.json()]).toEqual([400, { error: "EMARK_REJECTED" }]);
  expect((await send([MARK])).status).toBe(200);
  expect((await waiting)?.payload).toMatchObject({ lines: [{ productId: product.id, marks: [MARK] }] });
});
