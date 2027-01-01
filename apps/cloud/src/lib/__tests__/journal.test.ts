import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET } from "../../app/api/journal/route";
import { GET as PRODUCTS, POST as SAVE } from "../../app/api/products/route";
import { adminUpdateStore } from "../admin";
import { actAs } from "../audit";
import { addStaff, applyStockMove, createBranch, deleteProduct, importProducts, ingestSyncEvents, pullCatalog, registerStore, removeStaff, setBranchPrice, setStaffPin, setStaffRole, updateSettings, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readJournal } from "../journal";
import { addExpense, cancelExpense } from "../money";
import { addDays, dayOf } from "../period";
import { readXlsx } from "../product-import";
import { signSession } from "../session";

const TODAY = dayOf(Date.now());
const week = { from: addDays(TODAY, -7), to: TODAY };

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Journal ${n}`, ownerName: "Աննա", phone: `0777${String(n).padStart(5, "0")}`, email: `journal${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  const { storeId } = reg;
  const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, stockQty: 50 } as never);
  const save = (more: object) => upsertProduct(storeId, { ...milk, ...more } as never);
  const rows = async () => (await readJournal(storeId, week)).rows;
  const kinds = async () => (await rows()).map((r) => r.kind);
  const ev = (key: string, eventType: string, payload: Record<string, unknown>, ago = 0) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date(Date.now() - ago).toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  const owner = { userId: reg.user.id, organizationId: reg.organizationId, role: "owner" as const };
  return { ...reg, milk, save, rows, kinds, ev, owner };
}

describe("action journal", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync();
    actAs({ id: "u-1", name: "Գայանե" });
  });

  it("writes who changed a price and what it was before", async () => {
    const s = await shop();
    expect(await s.kinds()).toEqual(["product_new"]);
    await s.save({ salePriceAmd: 450 });
    await s.save({ salePriceAmd: 450, nameRu: "Молоко 1 л" });
    await s.save({ salePriceAmd: 450, nameRu: "Молоко 1 л" });
    const rows = await s.rows();
    const [edit, price] = [rows.find((r) => r.kind === "product_edit"), rows.find((r) => r.kind === "price")];
    expect(rows).toHaveLength(3);
    expect(price).toMatchObject({ kind: "price", who: "Գայանե", whoId: "u-1", title: "Կաթ", changes: [{ field: "salePriceAmd", from: 500, to: 450 }] });
    expect(edit).toMatchObject({ kind: "product_edit", changes: [{ field: "nameRu", from: "Молоко", to: "Молоко 1 л" }] });
    await deleteProduct(s.storeId, s.milk.id);
    expect((await s.rows()).find((r) => r.kind === "product_delete")).toMatchObject({ changes: [{ field: "salePriceAmd", from: 450, to: null }] });
  });

  it("keeps one line for a price of one branch and for a long import", async () => {
    const s = await shop();
    await adminUpdateStore(s.storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 });
    const { branch } = await createBranch(s.storeId, { name: "Կոմիտաս", address: "x" } as never);
    await setBranchPrice(s.storeId, branch.id, s.milk.id, 600);
    await setBranchPrice(s.storeId, branch.id, s.milk.id, null);
    const prices = (await s.rows()).filter((r) => r.kind === "price");
    expect(prices.map((r) => [r.branch, r.changes[0]!.from, r.changes[0]!.to]).sort()).toEqual([["Կոմիտաս", 500, 600], ["Կոմիտաս", 600, 500]]);
    await importProducts(s.storeId, Array.from({ length: 25 }, (_, i) => ({ sku: `N${i}`, nameHy: `Ապրանք ${i}`, nameRu: `Товар ${i}`, adgCode: "1905", unit: "հատ", price: 100 })) as never);
    expect((await s.rows()).filter((r) => r.qty > 1)).toMatchObject([{ kind: "product_new", qty: 25, title: "" }]);
  });

  it("sees staff, settings, write-offs and canceled documents, never a password", async () => {
    const s = await shop();
    const person = await addStaff(s.organizationId, s.storeId, { name: "Արամ", email: `aram${seq}@shop.am`, password: "secret1", role: "cashier" });
    await setStaffRole(s.owner, person.id, "manager");
    await setStaffPin(s.owner, person.id, "4821");
    await removeStaff(s.owner, person.id);
    await updateSettings(s.storeId, { address: "Երևան, Աբովյան 1" });
    await applyStockMove(s.storeId, { productId: s.milk.id, type: "writeoff", qty: 3, note: "Ժամկետանց" } as never);
    const expense = await addExpense(s.storeId, { kind: "rent", amountAmd: 1000, method: "cash" }, "x");
    await cancelExpense(s.storeId, expense.id);
    // за одну миллисекунду успевает несколько действий: порядок проверяем не здесь
    const rows = await s.rows();
    const row = (kind: string) => rows.filter((r) => r.kind === kind);
    expect(rows.map((r) => r.kind).sort()).toEqual(["doc_cancel", "product_new", "settings", "staff_new", "staff_remove", "staff_role", "staff_secret", "writeoff"]);
    expect(row("staff_role")[0]!.changes).toEqual([{ field: "role", from: "cashier", to: "manager" }]);
    expect(row("settings")[0]!.changes).toEqual([{ field: "address", from: null, to: "Երևան, Աբովյան 1" }]);
    expect(row("writeoff")[0]).toMatchObject({ title: "Կաթ", qty: 3, note: "Ժամկետանց", amountAmd: 900 });
    expect(JSON.stringify(rows)).not.toMatch(/scrypt|4821|secret1/);
  });

  it("names the person and the time of a till, even when the price was put back before the sync", async () => {
    const s = await shop();
    await pullCatalog(s.storeId);
    const cashier = await addStaff(s.organizationId, s.storeId, { name: "Կարեն", email: `karen${seq}@shop.am`, password: "secret1", role: "manager" });
    const before = (await s.rows()).length;
    const product = { id: s.milk.id, sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", dep: 1, unit: "հատ", barcodes: [], costPriceAmd: 300 };
    await ingestSyncEvents(s.storeId, [
      s.ev("low", "PRODUCT_UPSERTED", { ...product, salePriceAmd: 100, by: { id: cashier.id, name: "K" } }, 7_200_000),
      s.ev("back", "PRODUCT_UPSERTED", { ...product, salePriceAmd: 500, by: { id: cashier.id, name: "K" } }, 3_600_000),
      s.ev("old", "PRODUCT_UPSERTED", { ...product, salePriceAmd: 510 }),
    ]);
    const rows = (await s.rows()).filter((r) => r.kind === "price");
    expect((await s.rows()).length).toBe(before + 3);
    expect(rows.map((r) => [r.who, r.changes[0]!.from, r.changes[0]!.to])).toEqual([["", 500, 510], ["Կարեն", 100, 500], ["Կարեն", 500, 100]]);
    expect(Date.now() - Date.parse(rows[2]!.at)).toBeGreaterThan(7_000_000);
  });

  it("shows returns, discounts, shifts and cash next to the changes", async () => {
    const s = await shop();
    await pullCatalog(s.storeId);
    const at = (ago: number) => new Date(Date.now() - ago).toISOString();
    const line = { rpid: 0, productId: s.milk.id, productName: "Կաթ", adgCode: "0401", dep: 1, unit: "հատ", unitPriceAmd: 500 };
    await ingestSyncEvents(s.storeId, [
      s.ev("o", "SHIFT_OPENED", { shiftId: `${s.storeId}-sh`, cashierId: s.user.id, openingCashAmd: 1000, openedAt: at(9000) }),
      s.ev("s1", "SALE_COMPLETED", { receiptId: `${s.storeId}-r1`, shiftId: `${s.storeId}-sh`, totalAmd: 900, cashAmd: 900, cardAmd: 0, createdAt: at(8000), fiscal: { rseq: 7, crn: "1", fiscal: "F" }, items: [{ ...line, qty: 2, discountAmd: 100, lineTotalAmd: 900 }] }),
      s.ev("s2", "SALE_COMPLETED", { receiptId: `${s.storeId}-r2`, shiftId: `${s.storeId}-sh`, totalAmd: 500, cashAmd: 500, cardAmd: 0, createdAt: at(7000), fiscal: { rseq: 8, crn: "1", fiscal: "F" }, items: [{ ...line, qty: 1, discountAmd: 0, lineTotalAmd: 500 }] }),
      s.ev("rt", "RETURN_COMPLETED", { receiptId: `${s.storeId}-r3`, originalReceiptId: `${s.storeId}-r2`, shiftId: `${s.storeId}-sh`, refundAmount: 500, split: { cashAmountForReturn: 500, cardAmountForReturn: 0 }, createdAt: at(6000), fiscal: { rseq: 9, crn: "1", fiscal: "F" }, items: [{ rpid: 0, productId: s.milk.id, quantity: 1, lineRefundAmd: 500 }] }),
      s.ev("c", "CASH_OP_RECORDED", { cashOpId: `${s.storeId}-c`, shiftId: `${s.storeId}-sh`, isCashIn: false, amountAmd: 300, description: "Такси", createdAt: at(5000) }),
      s.ev("z", "SHIFT_CLOSED", { shiftId: `${s.storeId}-sh`, closingCashAmd: 1500, closedAt: at(4000) }),
    ]);
    const rows = (await s.rows()).filter((r) => !r.kind.startsWith("product")).reverse();
    expect(rows.map((r) => [r.kind, r.amountAmd, r.note])).toEqual([["shift_open", 1000, ""], ["discount", 100, "№ 7"], ["return", 500, "№ 9"], ["cash_out", 300, ""], ["shift_close", 1500, "-100"]]);
    expect(rows.every((r) => r.who === "Աննա")).toBe(true);
  });

  it("belongs to the owner only and goes to Excel", async () => {
    const s = await shop();
    const as = (role: "owner" | "manager" | "accountant" | "cashier", userId = s.user.id) => ({ "content-type": "application/json", authorization: `Bearer ${signSession({ userId, organizationId: s.organizationId, storeId: s.storeId, role, name: "Աննա", branchId: null, terminalId: null, exp: Date.now() + 60_000 })}` });
    const url = `https://x.test/api/journal?from=${week.from}&to=${week.to}&locale=ru`;
    for (const role of ["manager", "accountant", "cashier"] as const) {
      const person = await addStaff(s.organizationId, s.storeId, { name: role, email: `${role}-j${seq}@shop.am`, password: "secret1", role });
      expect((await GET(new Request(url, { headers: as(role, person.id) }))).status, role).toBe(403);
    }
    // человек берётся из входа, а не из того, что прислала страница
    const saved = await SAVE(new Request("https://x.test/api/products", { method: "POST", headers: as("owner"), body: JSON.stringify({ ...s.milk, salePriceAmd: 555, who: "чужой" }) }));
    expect(saved.status).toBeLessThan(300);
    expect((await PRODUCTS(new Request("https://x.test/api/products", { headers: as("owner") }))).status).toBe(200);
    const { rows } = (await (await GET(new Request(url, { headers: as("owner") }))).json()) as { rows: Array<{ kind: string; who: string }> };
    expect(rows.find((r) => r.kind === "price")).toMatchObject({ who: "Աննա" });
    const book = readXlsx(Buffer.from(await (await GET(new Request(`${url}&format=xlsx&group=prices`, { headers: as("owner") }))).arrayBuffer()));
    expect(book.flat()).toEqual(expect.arrayContaining(["Изменена цена", "Цена: 500 ֏ → 555 ֏"]));
    expect(book.flat()).not.toContain("Добавлен сотрудник");
    expect((await GET(new Request("https://x.test/api/journal?from=x&to=y", { headers: as("owner") }))).status).toBe(400);
  });
});
