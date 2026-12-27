import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { emptyDatabase } from "../types";
import { dashboard, getStore, ingestSyncEvents, listProducts, listReceipts, listShifts, registerStore, upsertProduct } from "../domain";

let phoneSeq = 0;
async function shop(email: string) {
  const reg = await registerStore({
    storeName: "Shop", ownerName: "Owner", phone: `0991${String(++phoneSeq).padStart(5, "0")}`, email, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const product = await upsertProduct(reg.storeId, {
    sku: "HAC-01", nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", unit: "հատ", salePriceAmd: 250, stockQty: 10,
  } as never);
  return { storeId: reg.storeId, product };
}

function ev(storeId: string, key: string, eventType: string, payload: Record<string, unknown>) {
  return {
    id: key, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload,
    createdAt: new Date().toISOString(), status: "pending" as const, attempts: 0, lastError: null,
  } as never;
}

describe("till events become receipts, stock and shifts the owner sees on the web", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("applies shift, sale, cash op, return and close exactly once", async () => {
    const { storeId, product } = await shop("sync1@shop.am");
    const fiscal = { rseq: 1, crn: "12345678", fiscal: "FISC-1" };
    const events = [
      ev(storeId, "k-open", "SHIFT_OPENED", { shiftId: "sh1", cashierId: "c1", openingCashAmd: 1000, openedAt: new Date().toISOString() }),
      ev(storeId, "k-sale", "SALE_COMPLETED", {
        receiptId: "r1", shiftId: "sh1", totalAmd: 750, cashAmd: 750, cardAmd: 0, fiscal, createdAt: new Date().toISOString(),
        items: [{ rpid: 0, productId: product.id, productName: "Հաց", adgCode: "1905", dep: 1, unit: "հատ", qty: 3, unitPriceAmd: 250, discountAmd: 0, lineTotalAmd: 750 }],
      }),
      ev(storeId, "k-cash", "CASH_OP_RECORDED", { cashOpId: "co1", shiftId: "sh1", isCashIn: true, amountAmd: 500, description: "x", createdAt: new Date().toISOString() }),
      ev(storeId, "k-ret", "RETURN_COMPLETED", {
        receiptId: "r2", originalReceiptId: "r1", shiftId: "sh1", refundAmount: 250,
        split: { cashAmountForReturn: 250, cardAmountForReturn: 0 }, items: [{ rpid: 0, quantity: 1, lineRefundAmd: 250, productId: product.id }],
        fiscal: { rseq: 2, crn: "12345678", fiscal: "FISC-2" }, createdAt: new Date().toISOString(),
      }),
    ];
    await ingestSyncEvents(storeId, events);
    await ingestSyncEvents(storeId, events); // повторная отправка не дублирует

    const receipts = await listReceipts(storeId, "all");
    expect(receipts).toHaveLength(2);
    expect(receipts.find((r) => r.type === "sale")?.items[0]?.productName).toBe("Հաց");
    expect(receipts.find((r) => r.type === "return")?.originalReceiptId).toBe("r1");
    const stock = (await listProducts(storeId, "all")).find((p) => p.id === product.id)!.stockQty;
    expect(stock).toBe(10 - 3 + 1);
    const shifts = await listShifts(storeId, "all");
    expect(shifts).toHaveLength(1);

    await ingestSyncEvents(storeId, [ev(storeId, "k-close", "SHIFT_CLOSED", { shiftId: "sh1", closingCashAmd: 2000, zReportFiscal: "Z1", closedAt: new Date().toISOString() })]);
    const closed = (await listShifts(storeId, "all"))[0]!;
    expect(closed.closedAt).not.toBeNull();
    expect(closed.expectedCashAmd).toBe(1000 + 750 + 500 - 250);
    const dash = await dashboard(storeId, "all", "all");
    expect(JSON.stringify(dash)).toContain("750");
  });

  it("never mixes two stores", async () => {
    const a = await shop("sync-a@shop.am");
    const b = await shop("sync-b@shop.am");
    await ingestSyncEvents(a.storeId, [
      ev(a.storeId, "a-open", "SHIFT_OPENED", { shiftId: "sha", cashierId: "c", openingCashAmd: 0, openedAt: new Date().toISOString() }),
      ev(a.storeId, "a-sale", "SALE_COMPLETED", { receiptId: "ra", shiftId: "sha", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 1, crn: "1", fiscal: "F" }, createdAt: new Date().toISOString(), items: [{ rpid: 0, productId: a.product.id, qty: 1, lineTotalAmd: 250 }] }),
    ]);
    // событие магазина B со ссылкой на смену магазина A игнорируется
    await ingestSyncEvents(b.storeId, [
      ev(b.storeId, "b-sale", "SALE_COMPLETED", { receiptId: "rb", shiftId: "sha", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 1, crn: "1", fiscal: "F" }, createdAt: new Date().toISOString(), items: [{ rpid: 0, productId: a.product.id, qty: 5, lineTotalAmd: 250 }] }),
    ]);
    expect(await listReceipts(a.storeId, "all")).toHaveLength(1);
    expect(await listReceipts(b.storeId, "all")).toHaveLength(0);
    expect((await listProducts(a.storeId, "all")).find((p) => p.id === a.product.id)!.stockQty).toBe(9);
    void getStore;
  });

  it("closes a stale open shift of the same till when the till opens a new one", async () => {
    const { storeId } = await shop("sync-stale@shop.am");
    const open = (id: string) => ev(storeId, `k-${id}`, "SHIFT_OPENED", { shiftId: id, cashierId: "c1", openingCashAmd: 0, openedAt: new Date().toISOString() });
    await ingestSyncEvents(storeId, [open("old"), open("new")]);
    const shifts = await listShifts(storeId, "all", "all");
    expect(shifts.find((s) => s.id === "old")?.closedAt).toBeTruthy();
    expect(shifts.find((s) => s.id === "new")?.closedAt).toBeNull();
  });
});
