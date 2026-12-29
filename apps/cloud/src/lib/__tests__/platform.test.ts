import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as idramCallback } from "../../app/api/billing/idram/callback/route";
import { GET as adminStores, POST as adminStoreAct } from "../../app/api/admin/stores/route";
import { POST as adminImport } from "../../app/api/admin/stores/import/route";
import { GET as adminPayments, POST as adminPay } from "../../app/api/admin/payments/route";
import { GET as adminCatalog } from "../../app/api/admin/catalog/route";
import { ADMIN_COOKIE, adminUpdateStore, signAdminSession } from "../admin";
import { parseCatalogUpload, catalogTemplateCsv } from "../catalog-import";
import { productTemplateCsv } from "../product-import";
import {
  completeSale, createInvoice, deleteProduct, getStore, getStoreByToken, getSubscription, importProducts, ingestSyncEvents, listProducts, markInvoicePaid,
  listReceipts, listStoreBranches, loginUser, openShift, pullCatalog, recordPayment, registerStore, upsertProduct,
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
    expect(sub).toMatchObject({ planId: "network", status: "active", seatLimit: 3 });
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
    const fields = { recAccount: "100000000", amount: "14900.00", secretKey: "marketpro-idram-dev-secret", billNo: invoice.billNo, payerAccount: "1", transId: "1", transDate: "1" };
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

describe("platform owner panel", () => {
  beforeEach(() => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@marketpro.am");
  });
  const url = "http://x/api/admin";
  const as = (cookie: string, init: RequestInit = {}) => new Request(url, { ...init, headers: { cookie } });
  const boss = () => `${ADMIN_COOKIE}=${encodeURIComponent(signAdminSession("boss@marketpro.am"))}`;
  const post = (body: unknown) => as(boss(), { method: "POST", body: JSON.stringify(body) });

  it("is closed for everyone else, including shop owners", async () => {
    const { user, organizationId, storeId } = await shop();
    const owner = `mp_session=${signSession({ userId: user.id, organizationId, storeId, role: "owner", name: "O", exp: Date.now() + 60000 })}`;
    const stranger = `${ADMIN_COOKIE}=${encodeURIComponent(signAdminSession("someone@else.am"))}`;
    for (const cookie of ["", owner, stranger, `${ADMIN_COOKIE}=forged.sig`]) {
      for (const route of [adminStores, adminPayments, adminCatalog]) expect((await route(as(cookie))).status).toBe(403);
      for (const route of [adminStoreAct, adminPay, adminImport]) {
        expect((await route(as(cookie, { method: "POST", body: JSON.stringify({ storeId, action: "suspend" }) }))).status).toBe(403);
      }
    }
    expect((await getStore(storeId))?.status).toBe("active");
  });

  it("shows shops and their payments without sales, prices or keys", async () => {
    const { storeId, organizationId } = await shop();
    await upsertProduct(storeId, { sku: "SECRET-SKU", nameHy: "Գաղտնի ապրանք", nameRu: "x", adgCode: "0401", salePriceAmd: 98765 });
    await createInvoice(organizationId, "pro", "bank");
    const store = (await getStore(storeId))!;
    const shops = await (await adminStores(as(boss()))).text();
    expect(JSON.parse(shops).stores[0]).toMatchObject({ id: storeId, productCount: 1, subscription: { planId: "start", status: "trial" } });
    for (const secret of [store.syncToken, "SECRET-SKU", "98765", "passwordHash", "bindToken", "receipt", "totalAmd"]) expect(shops).not.toContain(secret);
    expect((await (await adminPayments(as(boss()))).json()).payments).toMatchObject([{ storeId, planId: "pro", amountAmd: 9900, status: "pending" }]);
  });

  it("confirms a bank transfer once and cannot cancel it afterwards", async () => {
    const { organizationId } = await shop();
    const { billNo } = await createInvoice(organizationId, "pro", "bank");
    expect((await adminPay(post({ action: "confirm", billNo }))).status).toBe(200);
    expect((await getSubscription(organizationId))).toMatchObject({ planId: "pro", status: "active" });
    expect((await adminPay(post({ action: "cancel", billNo }))).status).toBe(409);
  });

  it("sets and clears limits by hand and pauses a shop", async () => {
    const { storeId } = await shop();
    const limits = async () => (await (await adminStores(as(boss()))).json()).stores[0].subscription;
    await adminStoreAct(post({ action: "limits", storeId, maxTerminals: 7, maxBranches: 2 }));
    expect(await limits()).toMatchObject({ maxTerminals: 7, maxBranches: 2, customLimits: true });
    await adminStoreAct(post({ action: "limits", storeId, maxTerminals: null, maxBranches: null }));
    expect(await limits()).toMatchObject({ maxTerminals: 1, maxBranches: 1, customLimits: false });
    expect((await adminStoreAct(post({ action: "limits", storeId, maxTerminals: 0 }))).status).toBe(400);
    await adminStoreAct(post({ action: "suspend", storeId }));
    expect((await getStore(storeId))?.status).toBe("suspended");
  });

  it("deletes a shop for good, only by its exact name, and touches nobody else", async () => {
    const gone = await shop();
    const next = await shop();
    const sell = async ({ storeId, user, branchId, terminalId }: Awaited<ReturnType<typeof shop>>) => {
      await openShift(storeId, user.id, 1000, branchId, terminalId);
      const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", dep: 1, salePriceAmd: 620, stockQty: 9, barcodes: ["4850001000016"] }, branchId);
      await completeSale(storeId, user.id, { lines: [{ productId: milk.id, qty: 1, discountPct: 0 }], cashAmd: 620, cardAmd: 0, idramAmd: 0, branchId, terminalId });
    };
    await sell(gone);
    await sell(next);
    const paid = await createInvoice(gone.organizationId, "pro", "bank");
    await markInvoicePaid(paid.billNo, null);
    const name = (await getStore(gone.storeId))!.name;
    const cookie = `mp_session=${signSession({ userId: gone.user.id, organizationId: gone.organizationId, storeId: gone.storeId, role: "owner", name: "O", exp: Date.now() + 60000 })}`;
    expect(requireSession(as(cookie))).not.toBeInstanceOf(Response);

    for (const typed of ["", "shop", `${name} 2`]) expect((await adminStoreAct(post({ action: "delete", storeId: gone.storeId, name: typed }))).status).toBe(409);
    expect((await getStore(gone.storeId))?.name).toBe(name);
    expect((await adminStoreAct(post({ action: "delete", storeId: gone.storeId, name: ` ${name} ` }))).status).toBe(200);

    expect(await getStore(gone.storeId)).toBeFalsy();
    expect((requireSession(as(cookie)) as Response).status).toBe(401);
    await expect(loginUser(gone.user.email!, "secret1")).rejects.toThrow();
    expect(await listProducts(gone.storeId, "all")).toEqual([]);
    expect(await listReceipts(gone.storeId)).toEqual([]);
    expect((await adminStoreAct(post({ action: "delete", storeId: gone.storeId, name }))).status).toBe(404);
    // оплаченный счёт остаётся для бухгалтерии, под названием организации
    expect((await (await adminPayments(as(boss()))).json()).payments).toMatchObject([{ billNo: paid.billNo, storeName: name, status: "paid" }]);

    expect(await listReceipts(next.storeId)).toHaveLength(1);
    expect(await listProducts(next.storeId, "all")).toHaveLength(1);
    expect((await loginUser(next.user.email!, "secret1")).id).toBe(next.user.id);
    expect(await listStoreBranches(next.storeId)).toHaveLength(1);
  });

  it("frees the e-mail, phone and tax number of a deleted shop", async () => {
    const same = { storeName: "Again", ownerName: "Owner", phone: "097799001", email: "again@shop.am", password: "secret1", taxRegime: "turnover" as const, defaultDep: 1, consent: true, tin: "29999001" };
    const first = await registerStore(same);
    await expect(registerStore(same)).rejects.toThrow();
    await adminStoreAct(post({ action: "delete", storeId: first.storeId, name: "Again" }));
    const second = await registerStore(same);
    expect(second.storeId).not.toBe(first.storeId);
    expect((await loginUser("again@shop.am", "secret1")).id).toBe(second.user.id);
  });

  it("loads goods into the chosen shop only", async () => {
    const first = await shop();
    const second = await shop();
    const body = new FormData();
    body.set("storeId", second.storeId);
    body.set("file", new File([productTemplateCsv()], "goods.csv"));
    expect(await (await adminImport(as(boss(), { method: "POST", body }))).json()).toMatchObject({ created: 1, updated: 0, errorCount: 0 });
    expect(await listProducts(first.storeId, "all")).toHaveLength(0);
    expect(await listProducts(second.storeId, "all")).toMatchObject([{ nameHy: "Կաթ 1 լ", salePriceAmd: 620, stockQty: 10 }]);
  });

  it("reads the common base from an ordinary shop file: its own column names, lost zeros, one language", () => {
    const file = (text: string) => parseCatalogUpload("base.csv", Buffer.from(text));
    expect(file("Наименование;Код ԱՏԳ ԱԱ;Штрихкод\nМолоко;401;4850000000013\n").rows).toMatchObject([{ nameHy: "Молоко", nameRu: "Молоко", atgCode: "0401", barcode: "4850000000013" }]);
    expect(file("Цена;Штрихкод\n500;4850000000013\n").errors).toMatchObject([{ message: "missing_required_columns" }]);
    // колонки с кодом нет вообще: строка возвращается с подсказкой и загружается с выбранным кодом
    const codeless = file("Наименование;Цена\nМолоко;500\n");
    expect(codeless).toMatchObject({ rows: [], needCode: [{ line: 2, nameRu: "Молоко", given: "" }] });
    expect(codeless.needCode[0]!.suggestions[0]!.code).toBe("0401");
    expect(parseCatalogUpload("base.csv", Buffer.from("Наименование;Цена\nМолоко;500\n"), { 2: "0401" })).toMatchObject({ rows: [{ nameHy: "Молоко", atgCode: "0401" }], errors: [], needCode: [] });
    expect(parseCatalogUpload("t.csv", Buffer.from(catalogTemplateCsv()))).toMatchObject({ errors: [], rows: [{ barcode: "", nameRu: "Молоко 1 л" }] });
  });
});
