import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as idramCallback } from "../../app/api/billing/idram/callback/route";
import { adminUpdateStore } from "../admin";
import {
  createInvoice, deleteProduct, getStore, getStoreByToken, getSubscription, importProducts, ingestSyncEvents, listProducts, markInvoicePaid,
  pullCatalog, recordPayment, registerStore, upsertProduct,
} from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { buildIdramChecksum } from "../idram";
import { deleteMasterCatalogItem, listMasterCatalog, searchMasterCatalog, upsertMasterCatalogItem } from "../master-catalog";
import { mapTable } from "../product-import";
import { requireOwner, requireSession } from "../rbac-http";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

let seq = 0;
async function shop() {
  const n = ++seq;
  return registerStore({
    storeName: `Shop ${n}`, ownerName: "Owner", phone: `0977${String(n).padStart(5, "0")}`, email: `p${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(20000000 + n),
  });
}
const daysLeft = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / 86400000);

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => void vi.unstubAllEnvs());

describe("subscription payments", () => {
  it("gives the new plan only after the money has come and keeps the unused days", async () => {
    const { organizationId } = await shop();
    const invoice = await createInvoice(organizationId, "network", "bank");
    expect((await getSubscription(organizationId))?.planId).toBe("start");
    expect((await createInvoice(organizationId, "network", "bank")).billNo).toBe(invoice.billNo);
    await markInvoicePaid(invoice.billNo, null);
    await markInvoicePaid(invoice.billNo, null);
    const sub = await getSubscription(organizationId);
    expect(sub).toMatchObject({ planId: "network", status: "active", seatLimit: 10 });
    expect(daysLeft(sub!.currentPeriodEnd)).toBe(14 + 30);
  });

  it("records a cash payment for several months and a free extension", async () => {
    const { storeId, organizationId } = await shop();
    await recordPayment({ storeId, planId: "pro", months: 3, amountAmd: 21000, method: "cash" });
    expect(daysLeft((await getSubscription(organizationId))!.currentPeriodEnd)).toBe(14 + 90);
    await recordPayment({ storeId, planId: "pro", months: 1, amountAmd: 0, method: "free" });
    expect(daysLeft((await getSubscription(organizationId))!.currentPeriodEnd)).toBe(14 + 120);
    await expect(recordPayment({ storeId, planId: "pro", months: 1, amountAmd: 0, method: "cash" })).rejects.toThrow("invalid_amount");
    await expect(recordPayment({ storeId, planId: "pro", months: 0, amountAmd: 5, method: "cash" })).rejects.toThrow("invalid_months");
  });

  it("refuses every Idram answer while the platform has no Idram keys of its own", async () => {
    vi.stubEnv("IDRAM_REC_ACCOUNT", "");
    vi.stubEnv("IDRAM_SECRET_KEY", "");
    vi.stubEnv("EDP_SECRET_KEY", "");
    const { organizationId } = await shop();
    const invoice = await createInvoice(organizationId, "network", "idram");
    // подделка с ключом, который лежал в открытом коде
    const fields = { recAccount: "100000000", amount: "15000.00", secretKey: "marketpro-idram-dev-secret", billNo: invoice.billNo, payerAccount: "1", transId: "1", transDate: "1" };
    const answer = () =>
      idramCallback(new Request("http://x/api/billing/idram/callback", {
        method: "POST",
        body: new URLSearchParams({
          EDP_BILL_NO: fields.billNo, EDP_REC_ACCOUNT: fields.recAccount, EDP_AMOUNT: fields.amount, EDP_PAYER_ACCOUNT: "1", EDP_TRANS_ID: "1",
          EDP_TRANS_DATE: "1", EDP_CHECKSUM: buildIdramChecksum(fields),
        }).toString(),
      }));
    expect((await answer()).status).toBe(400);
    expect((await getSubscription(organizationId))?.planId).toBe("start");
    vi.stubEnv("IDRAM_REC_ACCOUNT", "100000000");
    vi.stubEnv("IDRAM_SECRET_KEY", "real");
    expect((await answer()).status).toBe(400);
  });
});

describe("suspended store", () => {
  it("closes the cabinet and the sync, leaves payment open and opens again after paying", async () => {
    const { storeId, organizationId, user } = await shop();
    const token = (await getStore(storeId))!.syncToken;
    const request = new Request("http://x/", {
      headers: { authorization: `Bearer ${signSession({ userId: user.id, organizationId, storeId, role: "owner", name: "O", exp: Date.now() + 60000 })}` },
    });
    expect(requireSession(request)).not.toBeInstanceOf(Response);
    await adminUpdateStore(storeId, { status: "suspended" });
    expect((requireSession(request) as Response).status).toBe(403);
    expect(requireOwner(request, { allowSuspended: true })).not.toBeInstanceOf(Response);
    await expect(getStoreByToken(token)).rejects.toThrow("store_suspended");
    await expect(ingestSyncEvents(storeId, [])).rejects.toThrow("store_suspended");
    await expect(pullCatalog(storeId)).rejects.toThrow("store_suspended");
    await recordPayment({ storeId, planId: "start", months: 1, amountAmd: 3000, method: "bank" });
    expect(requireSession(request)).not.toBeInstanceOf(Response);
  });
});

describe("common catalog", () => {
  it("goes to a till only when it has changed", async () => {
    const { storeId } = await shop();
    const first = await pullCatalog(storeId);
    expect(first.masterCatalog.length).toBeGreaterThan(100);
    expect((await pullCatalog(storeId, undefined, { catalogVersion: first.catalogVersion })).masterCatalog).toHaveLength(0);
    await upsertMasterCatalogItem({ barcode: "4850000000013", nameHy: "Կաթ", nameRu: "Молоко", unit: "հատ", atgCode: "0401" });
    const next = await pullCatalog(storeId, undefined, { catalogVersion: first.catalogVersion });
    expect(next.masterCatalog.length).toBe(first.masterCatalog.length + 1);
  });

  it("does not bring back what the platform owner has deleted", async () => {
    const [item, ...rest] = await searchMasterCatalog("", 5000);
    await deleteMasterCatalogItem(item!.id);
    expect(await listMasterCatalog()).toHaveLength(rest.length);
  });
});

describe("loading goods for one shop", () => {
  const table = (rows: string[][]) => mapTable([["название", "атг", "цена", "штрихкод", "количество"], ...rows]).rows;

  it("tells goods without a barcode apart by name, not by the line number", async () => {
    const { storeId } = await shop();
    await importProducts(storeId, table([["Хлеб", "1905", "250", "", "5"], ["Молоко", "0401", "500", "4850000000013", "3"]]));
    const again = await importProducts(storeId, table([["Сахар", "1701", "480", "", "7"], ["Хлеб", "1905", "300", "", "1"]]));
    expect(again).toMatchObject({ created: 1, updated: 1 });
    const goods = await listProducts(storeId, "all");
    expect(goods.map((p) => [p.nameRu, p.salePriceAmd, p.stockQty]).sort()).toEqual([["Молоко", 500, 3], ["Сахар", 480, 7], ["Хлеб", 300, 5]]);
  });

  it("finds a product by its barcode and writes nothing when one row is wrong", async () => {
    const { storeId } = await shop();
    await upsertProduct(storeId, { sku: "MY-1", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", salePriceAmd: 500, barcodes: ["4850000000013"] });
    await importProducts(storeId, table([["Молоко 1 л", "0401", "550", "4850000000013", ""]]));
    expect(await listProducts(storeId, "all")).toMatchObject([{ sku: "MY-1", salePriceAmd: 550, barcodes: ["4850000000013"] }]);
    const bad = [...table([["Сыр", "0406", "900", "", ""]]), { sku: "", nameHy: "X", nameRu: "X", adgCode: "9999x", price: 1 }];
    await expect(importProducts(storeId, bad)).rejects.toThrow("invalid_classifier");
    expect(await listProducts(storeId, "all")).toHaveLength(1);
  });

  it("brings a deleted product back instead of hiding the new one", async () => {
    const { storeId } = await shop();
    await importProducts(storeId, table([["Молоко", "0401", "500", "4850000000013", "3"]]));
    await deleteProduct(storeId, (await listProducts(storeId, "all"))[0]!.id);
    await importProducts(storeId, table([["Молоко", "0401", "520", "4850000000013", ""]]));
    expect(await listProducts(storeId, "all")).toMatchObject([{ salePriceAmd: 520 }]);
  });
});
