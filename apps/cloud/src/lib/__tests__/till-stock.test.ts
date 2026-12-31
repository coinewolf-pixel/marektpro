import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { GET } from "../../app/api/pos/route";
import { addStaff, pullCatalog, ingestSyncEvents, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
});

it("a cashier on the site till sees what is running out, and nothing about purchase prices", async () => {
  const reg = await registerStore({ storeName: "Low", ownerName: "Owner", phone: "077455001", email: "low@shop.am", password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  const good = (sku: string, stockQty: number, minStockQty = 0) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: sku, adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, stockQty, minStockQty } as never);
  const [milk, bread, sugar, salt, tea] = [await good("milk", 14), await good("bread", 3), await good("sugar", 2, 5), await good("salt", 0), await good("tea", 40)];
  const branch = (await pullCatalog(storeId)).branch!;
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
  const event = (key: string, eventType: string, payload: object) => ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: day(0), status: "pending", attempts: 0, lastError: null }) as never;
  const sale = (key: string, ago: number, items: Array<[{ id: string }, number]>) =>
    event(key, "SALE_COMPLETED", {
      receiptId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, totalAmd: 500, cashAmd: 500, cardAmd: 0, createdAt: day(ago), fiscal: { rseq: 1, crn: "31000000", fiscal: "F" },
      items: items.map(([product, qty], rpid) => ({ rpid, productId: product.id, productName: "x", adgCode: "0401", dep: 1, unit: "հատ", qty, unitPriceAmd: 500, discountAmd: 0, lineTotalAmd: 500 * qty })),
    });
  await ingestSyncEvents(storeId, [
    event("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: reg.user.id, openingCashAmd: 0, openedAt: day(20) }),
    // молоко: 12 за 2 дня, осталось 2; хлеб закончился; давняя продажа чая скорости не даёт
    sale("s1", 2, [[milk, 6]]), sale("s2", 1, [[milk, 6], [bread, 3]]), sale("s3", 19, [[tea, 30]]),
  ]);

  const cashier = await addStaff(reg.organizationId, storeId, { name: "c", email: "c@shop.am", password: "secret1", role: "cashier" } as never);
  const ask = async (query = "") => {
    const token = signSession({ userId: cashier.id, organizationId: reg.organizationId, storeId, role: "cashier", name: "c", branchId: null, terminalId: null, exp: Date.now() + 60_000 });
    return (await GET(new Request(`https://x.test/api/pos${query}`, { headers: { authorization: `Bearer ${token}` } }))).json();
  };
  for (const query of ["", `?branchId=${branch.id}`]) {
    const data = await ask(query);
    expect(data.alerts).toEqual({ [bread.id]: { level: "out", daysLeft: 0 }, [milk.id]: { level: "low", daysLeft: 1 }, [sugar.id]: { level: "low", daysLeft: null } });
    // закончившееся первым; соль без продаж и минимума не тревожит
    expect(Object.keys(data.alerts)[0]).toBe(bread.id);
    expect(data.alerts[salt.id]).toBeUndefined();
    expect(JSON.stringify(data)).not.toMatch(/"costPriceAmd":\s*\d/);
  }
});
