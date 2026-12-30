import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { emptyDatabase } from "../types";
import { applyStockBatch, bindTerminal, cancelDelivery, dashboard, deleteProduct, getDelivery, getStore, ingestSyncEvents, listDeliveries, listProducts, listReceipts, listShifts, parseDeviceAsk, pullCatalog, registerStore, upsertProduct } from "../domain";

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
    expect(closed).toMatchObject({ salesCount: 1, salesAmd: 750, returnsAmd: 250, cashAmd: 500, cardAmd: 0 });
    const dash = await dashboard(storeId, "all", "all");
    expect(JSON.stringify(dash)).toContain("750");
  });

  it("tells a till which receipts found on a shared ՀԴՄ belong to its neighbour", async () => {
    const { storeId, product } = await shop("sync-shared@shop.am");
    const branch = (await pullCatalog(storeId)).branch!;
    await bindTerminal({ storeId, deviceId: "pc-1", branchId: branch.id });
    const ask = parseDeviceAsk("31008940:102,103,103,0");
    expect(ask).toEqual([{ crn: "31008940", rseq: 102 }, { crn: "31008940", rseq: 103 }]);
    await ingestSyncEvents(storeId, [ev(storeId, "k-s", "SALE_COMPLETED", {
      receiptId: "s", shiftId: "sh", cashierId: "c1", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 102, crn: "31008940", fiscal: "F" }, createdAt: new Date().toISOString(),
      items: [{ rpid: 0, productId: product.id, qty: 1, unitPriceAmd: 250, lineTotalAmd: 250 }],
    })]);
    expect((await pullCatalog(storeId, undefined, { deviceId: "pc-1", deviceAsk: ask })).device).toEqual({ tills: 1, turn: 0, asked: [102, 103], known: [102] });
    expect((await pullCatalog(storeId, undefined, { deviceId: "pc-1" })).device).toEqual({ tills: 1, turn: 0, asked: [], known: [] });
    // чек другого магазина с тем же номером сюда не попадает
    const other = await shop("sync-shared2@shop.am");
    const place = (await pullCatalog(other.storeId)).branch!;
    await bindTerminal({ storeId: other.storeId, deviceId: "pc-2", branchId: place.id });
    expect((await pullCatalog(other.storeId, undefined, { deviceId: "pc-2", deviceAsk: ask })).device?.known).toEqual([]);
  });

  it("parses a device question strictly", () => {
    for (const bad of [null, "", "31008940", "a b:1", "31008940:1;2", `${"9".repeat(40)}:1`]) expect(parseDeviceAsk(bad)).toEqual([]);
    expect(parseDeviceAsk(`1:${Array.from({ length: 90 }, (_, i) => i + 1).join(",")}`)).toHaveLength(50);
  });

  it("counts a receipt punched on the ՀԴՄ itself once, whichever till reads it", async () => {
    const { storeId, product } = await shop("sync-device@shop.am");
    const at = new Date().toISOString();
    const sale = (id: string, rseq: number, fiscal: string, fromDevice?: true, crn = "31008940") =>
      ev(storeId, `k-${id}`, "SALE_COMPLETED", {
        receiptId: id, shiftId: `sh-${id}`, cashierId: "c1", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq, crn, fiscal }, fromDevice, createdAt: at,
        items: [{ rpid: 0, productId: product.id, qty: 1, unitPriceAmd: 250, lineTotalAmd: 250 }],
      });
    // компьютер и телефон забрали с аппарата один и тот же чек
    await ingestSyncEvents(storeId, [sale("pc", 102, "—", true)]);
    await ingestSyncEvents(storeId, [sale("phone", 102, "—", true)]);
    // чек телефона дошёл до кабинета раньше и позже, чем его прочитали с аппарата на компьютере
    await ingestSyncEvents(storeId, [sale("own-1", 103, "90000103"), sale("read-1", 103, "—", true)]);
    await ingestSyncEvents(storeId, [sale("read-2", 104, "—", true)]);
    await ingestSyncEvents(storeId, [sale("own-2", 104, "90000104")]);
    // другой аппарат и чек без номера аппарата остаются отдельными продажами
    await ingestSyncEvents(storeId, [sale("other", 102, "—", true, "31000001"), sale("lost-a", 9, "—", undefined, "—"), sale("lost-b", 9, "—", undefined, "—")]);
    expect((await listReceipts(storeId, "all")).map((r) => r.id).sort()).toEqual(["lost-a", "lost-b", "other", "own-1", "pc", "read-2"]);
    expect((await listProducts(storeId, "all")).find((p) => p.id === product.id)!.stockQty).toBe(10 - 6);
  });

  it("never mixes two stores", async () => {
    const a = await shop("sync-a@shop.am");
    const b = await shop("sync-b@shop.am");
    await ingestSyncEvents(a.storeId, [
      ev(a.storeId, "a-open", "SHIFT_OPENED", { shiftId: "sha", cashierId: "c", openingCashAmd: 0, openedAt: new Date().toISOString() }),
      ev(a.storeId, "a-sale", "SALE_COMPLETED", { receiptId: "ra", shiftId: "sha", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 1, crn: "1", fiscal: "F" }, createdAt: new Date().toISOString(), items: [{ rpid: 0, productId: a.product.id, qty: 1, lineTotalAmd: 250 }] }),
    ]);
    // чек магазина B со ссылкой на смену магазина A остаётся у B, в своей смене, и чужой склад не трогает
    await ingestSyncEvents(b.storeId, [
      ev(b.storeId, "b-sale", "SALE_COMPLETED", { receiptId: "rb", shiftId: "sha", totalAmd: 250, cashAmd: 250, cardAmd: 0, fiscal: { rseq: 1, crn: "1", fiscal: "F" }, createdAt: new Date().toISOString(), items: [{ rpid: 0, productId: a.product.id, qty: 5, lineTotalAmd: 250 }] }),
    ]);
    expect(await listReceipts(a.storeId, "all")).toHaveLength(1);
    const [shiftB] = await listShifts(b.storeId, "all");
    expect(shiftB!.id).not.toBe("sha");
    expect(await listReceipts(b.storeId, "all")).toMatchObject([{ id: "rb", shiftId: shiftB!.id }]);
    expect((await listShifts(a.storeId, "all"))[0]).toMatchObject({ id: "sha", salesAmd: 250 });
    expect((await listProducts(a.storeId, "all")).find((p) => p.id === a.product.id)!.stockQty).toBe(9);
    void getStore;
  });

  it("keeps a printed receipt even when the shift or the original sale never reached the site", async () => {
    const { storeId, product } = await shop("sync-lost@shop.am");
    const at = new Date().toISOString();
    const sale = (id: string, qty: number, lineTotalAmd: number) =>
      ev(storeId, `k-${id}`, "SALE_COMPLETED", {
        receiptId: id, shiftId: "never-opened", cashierId: "c1", totalAmd: lineTotalAmd, cashAmd: 0, cardAmd: lineTotalAmd, fiscal: { rseq: 5, crn: "1", fiscal: "F" }, createdAt: at,
        items: [{ rpid: 0, productId: product.id, productName: "Հաց", adgCode: "1905", dep: 1, unit: "հատ", qty, unitPriceAmd: 250, discountAmd: 0.35, lineTotalAmd }],
      });
    // суммы с сотыми: весовой товар и скидка
    await ingestSyncEvents(storeId, [sale("lost-1", 2, 499.65)]);
    await ingestSyncEvents(storeId, [sale("lost-2", 1, 249.65)]);
    await ingestSyncEvents(storeId, [
      ev(storeId, "k-back", "RETURN_COMPLETED", {
        receiptId: "back", originalReceiptId: "sold-before-connection", shiftId: "never-opened", refundAmount: 100.1,
        split: { cashAmountForReturn: 0, cardAmountForReturn: 100.1 }, items: [{ rpid: 0, quantity: 1, lineRefundAmd: 100.1, productId: product.id }],
        fiscal: { rseq: 6, crn: "1", fiscal: "F" }, createdAt: at,
      }),
    ]);
    const shifts = await listShifts(storeId, "all");
    expect(shifts).toHaveLength(1);
    expect(shifts[0]).toMatchObject({ salesCount: 2, salesAmd: 749.3, returnsAmd: 100.1, cardAmd: 649.2, cashAmd: 0 });
    const receipts = await listReceipts(storeId, "all");
    expect(receipts).toHaveLength(3);
    expect(receipts.find((r) => r.id === "lost-1")!.items[0]).toMatchObject({ discountAmd: 0.35, lineTotalAmd: 499.65 });
    expect(receipts.find((r) => r.id === "back")).toMatchObject({ originalReceiptId: null, totalAmd: 100.1 });
    expect((await listProducts(storeId, "all")).find((p) => p.id === product.id)!.stockQty).toBe(10 - 3 + 1);
    await ingestSyncEvents(storeId, [ev(storeId, "k-end", "SHIFT_CLOSED", { shiftId: "never-opened", closingCashAmd: 0, zReportFiscal: "Z", closedAt: at })]);
    expect((await listShifts(storeId, "all"))[0]!.closedAt).not.toBeNull();
  });

  it("closes a stale open shift of the same till when the till opens a new one", async () => {
    const { storeId } = await shop("sync-stale@shop.am");
    const open = (id: string) => ev(storeId, `k-${id}`, "SHIFT_OPENED", { shiftId: id, cashierId: "c1", openingCashAmd: 0, openedAt: new Date().toISOString() });
    await ingestSyncEvents(storeId, [open("old"), open("new")]);
    const shifts = await listShifts(storeId, "all", "all");
    expect(shifts.find((s) => s.id === "old")?.closedAt).toBeTruthy();
    expect(shifts.find((s) => s.id === "new")?.closedAt).toBeNull();
  });

  it("receives goods scanned on the till exactly once and falls back to the SKU", async () => {
    const { storeId, product } = await shop("sync-stock@shop.am");
    const receive = ev(storeId, "k-recv", "STOCK_MOVED", {
      type: "receive",
      lines: [{ productId: product.id, sku: "HAC-01", qty: 12, costPriceAmd: 180 }, { productId: "missing", sku: "NONE", qty: 3 }],
    });
    await ingestSyncEvents(storeId, [receive]);
    await ingestSyncEvents(storeId, [receive]);
    await ingestSyncEvents(storeId, [ev(storeId, "k-recv2", "STOCK_MOVED", { type: "receive", lines: [{ productId: "other-id", sku: "HAC-01", qty: 1.5 }] })]);
    const [row] = await listProducts(storeId, "all");
    expect(row).toMatchObject({ stockQty: 23.5, costPriceAmd: 180 });
  });

  it("takes the till snapshot unless the owner already moved this stock in the cabinet", async () => {
    const { storeId, product } = await shop("sync-snap@shop.am");
    const other = await upsertProduct(storeId, { sku: "KAT", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", salePriceAmd: 500, stockQty: 5 } as never);
    await applyStockBatch(storeId, { type: "receive", lines: [{ productId: other.id, qty: 20 }] });
    await ingestSyncEvents(storeId, [
      ev(storeId, "k-snap", "STOCK_SNAPSHOT", { lines: [{ productId: product.id, qty: 31 }, { productId: other.id, qty: 5 }] }),
    ]);
    const rows = await listProducts(storeId, "all");
    expect(rows.find((p) => p.id === product.id)?.stockQty).toBe(31);
    expect(rows.find((p) => p.id === other.id)?.stockQty).toBe(25);
  });

  it("applies a cabinet batch as a whole and only once", async () => {
    const { storeId, product } = await shop("batch@shop.am");
    const lines = [{ productId: product.id, qty: 4 }];
    await applyStockBatch(storeId, { batchId: "batch-12345", type: "receive", lines });
    await expect(applyStockBatch(storeId, { batchId: "batch-12345", type: "receive", lines })).rejects.toThrow("already_received");
    await expect(applyStockBatch(storeId, { type: "receive", lines: [...lines, { productId: "nope", qty: 1 }] })).rejects.toThrow("not_found");
    await expect(applyStockBatch(storeId, { type: "receive", lines: [{ productId: product.id, qty: -1 }] })).rejects.toThrow("invalid_move");
    expect((await listProducts(storeId, "all"))[0]?.stockQty).toBe(14);
  });

  it("takes the minimum stock from the till card and keeps it when an older till does not send it", async () => {
    const { storeId, product } = await shop("low@shop.am");
    const card = { id: product.id, sku: product.sku, nameHy: "Հաց", nameRu: "Хлеб", adgCode: "1905", salePriceAmd: 250 };
    await ingestSyncEvents(storeId, [ev(storeId, "k-min", "PRODUCT_UPSERTED", { ...card, minStockQty: 12 })]);
    expect((await listProducts(storeId, "all"))[0]?.minStockQty).toBe(12);
    await ingestSyncEvents(storeId, [ev(storeId, "k-old", "PRODUCT_UPSERTED", { ...card, salePriceAmd: 260 })]);
    expect((await listProducts(storeId, "all"))[0]).toMatchObject({ minStockQty: 12, salePriceAmd: 260, stockQty: 10 });
  });

  it("keeps supplier invoices from the cabinet and the till, and takes a mistaken one back once", async () => {
    const { storeId, product } = await shop("invoice@shop.am");
    const lines = [{ productId: product.id, qty: 6, costPriceAmd: 183.35 }];
    await applyStockBatch(storeId, { batchId: "invoice-0001", type: "receive", lines, delivery: { supplier: "Հաց ՍՊԸ", number: "Ա-15", date: "2026-12-27" } });
    await ingestSyncEvents(storeId, [
      ev(storeId, "till-batch-1", "STOCK_MOVED", { type: "receive", lines: [{ productId: product.id, qty: 4 }], delivery: { supplier: "Շուկա" } }),
      ev(storeId, "till-batch-2", "STOCK_MOVED", { type: "receive", lines: [{ productId: "gone", qty: 4 }] }),
    ]);
    const rows = await listDeliveries(storeId, "all");
    expect(rows).toHaveLength(2);
    const invoice = rows.find((d) => d.number === "Ա-15")!;
    expect(invoice).toMatchObject({ supplier: "Հաց ՍՊԸ", invoiceDate: "2026-12-27", totalAmd: 1100.1, positions: 1, canceledAt: null });
    expect((await getDelivery(storeId, invoice.id)).lines).toEqual([
      { productId: product.id, nameHy: "Հաց", nameRu: "Хлеб", unit: "հատ", qty: 6, costPriceAmd: 183.35, returnedQty: 0 },
    ]);
    expect((await listProducts(storeId, "all"))[0]).toMatchObject({ stockQty: 20, costPriceAmd: 183.35 });
    expect((await pullCatalog(storeId)).suppliers.sort()).toEqual(["Հաց ՍՊԸ", "Շուկա"]);

    await cancelDelivery(storeId, invoice.id);
    await cancelDelivery(storeId, invoice.id);
    expect((await listProducts(storeId, "all"))[0]?.stockQty).toBe(14);
    expect((await listDeliveries(storeId, "all")).find((d) => d.id === invoice.id)?.canceledAt).toBeTruthy();
    const stranger = await shop("invoice2@shop.am");
    await expect(cancelDelivery(stranger.storeId, invoice.id)).rejects.toThrow("not_found");
  });

  it("keeps one owner per barcode, so a till event can never jam the sync", async () => {
    const { storeId } = await shop("codes@shop.am");
    const code = "4850000000013";
    const base = { nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", salePriceAmd: 500, barcodes: [code] };
    const first = await upsertProduct(storeId, { sku: "A", ...base } as never);
    await expect(upsertProduct(storeId, { sku: "B", ...base } as never)).rejects.toThrow("barcode_taken");
    await ingestSyncEvents(storeId, [ev(storeId, "k-up", "PRODUCT_UPSERTED", { id: "till-product", sku: "C", ...base })]);
    const rows = await listProducts(storeId, "all");
    expect(rows.find((p) => p.id === first.id)?.barcodes).toEqual([]);
    expect(rows.find((p) => p.id === "till-product")?.barcodes).toEqual([code]);
    // удалённый товар можно завести заново с тем же кодом
    await deleteProduct(storeId, "till-product");
    const again = await upsertProduct(storeId, { sku: "C", ...base } as never);
    expect((await listProducts(storeId, "all")).map((p) => p.id)).toContain(again.id);
  });
});
