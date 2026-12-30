import path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as statementFile } from "../../app/api/suppliers/statement/route";
import { GET as list, POST as act } from "../../app/api/suppliers/route";
import { POST as stockPost } from "../../app/api/stock/route";
import { addStaff, applyStockBatch, cancelDelivery, getDelivery, listDeliveries, listProducts, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addDays, dayOf } from "../period";
import { mutateDb } from "../persistence";
import { purchasesReport, stockReport } from "../reports";
import { signSession } from "../session";
import { adminDeleteStore } from "../store-delete";
import { cancelSupplierPayment, listSuppliers, paySupplier, returnToSupplier, saveSupplier, supplierStatement } from "../suppliers";
import { emptyDatabase } from "../types";

const TODAY = dayOf(Date.now());
let seq = 0;

async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Sup ${n}`, ownerName: "Արամ", phone: `0775${String(n).padStart(5, "0")}`, email: `sup${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const { storeId } = reg;
  const add = (sku: string, cost: number) => upsertProduct(storeId, { sku, nameHy: sku, nameRu: sku, adgCode: "1905", unit: "հատ", salePriceAmd: 900, costPriceAmd: cost, stockQty: 0 } as never);
  const [milk, bread] = [await add("MILK", 300), await add("BREAD", 100)];
  const receive = (batchId: string, supplier: string, number: string, lines: Array<{ productId: string; qty: number; costPriceAmd?: number }>, paid?: { amountAmd: number; method: "cash" | "bank" }) =>
    applyStockBatch(storeId, { batchId, type: "receive", lines, delivery: { supplier, number, date: null }, paid, author: "Արամ" });
  const stock = async () => Object.fromEntries((await listProducts(storeId)).map((p) => [p.sku, p.stockQty]));
  const delivery = async (number: string) => (await listDeliveries(storeId)).find((d) => d.number === number)!;
  return { ...reg, milk, bread, receive, stock, delivery };
}

describe("suppliers and what the shop owes them", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("counts the debt: deliveries less returns and payments, however the name was typed", async () => {
    const s = await shop();
    await s.receive("deliv-one", "«Աշտարակ Կաթ» ՓԲԸ", "A-1", [{ productId: s.milk.id, qty: 10 }], { amountAmd: 1000, method: "cash" });
    await s.receive("deliv-two", "Աշտարակ կաթ ՓԲԸ", "A-2", [{ productId: s.milk.id, qty: 5, costPriceAmd: 320 }]);
    const [only, ...rest] = await listSuppliers(s.storeId);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ receivedAmd: 4600, paidAmd: 1000, returnedAmd: 0, debtAmd: 3600 });
    const payment = await paySupplier(s.storeId, only!.key, { amountAmd: 600.5, method: "bank" }, "Լիլիթ");
    expect((await listSuppliers(s.storeId))[0]!.debtAmd).toBe(2999.5);
    await cancelSupplierPayment(s.storeId, payment.id);
    expect((await listSuppliers(s.storeId))[0]!.debtAmd).toBe(3600);
    // отменённый приход из долга уходит, оплата остаётся
    await cancelDelivery(s.storeId, (await s.delivery("A-1")).id);
    expect((await listSuppliers(s.storeId))[0]).toMatchObject({ receivedAmd: 1600, debtAmd: 600 });
  });

  it("does not call a delivery written before this section a debt", async () => {
    const s = await shop();
    await s.receive("deliv-old", "Աշտարակ", "A-0", [{ productId: s.milk.id, qty: 10 }]);
    const { id } = await s.delivery("A-0");
    await mutateDb({ store: s.storeId, deliveries: { ids: [id] } }, (db) => void (db.deliveries[0]!.inDebt = false));
    // возврат по такому приходу долг тоже не меняет
    await returnToSupplier(s.storeId, id, { lines: [{ productId: s.milk.id, qty: 1 }] });
    const [row] = await listSuppliers(s.storeId);
    expect(row).toMatchObject({ receivedAmd: 0, returnedAmd: 0, debtAmd: 0, oldDeliveries: 1 });
    expect((await supplierStatement(s.storeId, row!.key, { from: TODAY, to: TODAY })).lines).toEqual([]);
  });

  it("sends goods back by the price they came at, and never more than came", async () => {
    const s = await shop();
    await s.receive("deliv-one", "Աշտարակ", "A-1", [{ productId: s.milk.id, qty: 10 }, { productId: s.bread.id, qty: 4 }]);
    const { id } = await s.delivery("A-1");
    // закупка подорожала уже после прихода
    await s.receive("deliv-two", "Աշտարակ", "A-2", [{ productId: s.milk.id, qty: 1, costPriceAmd: 500 }]);
    const document = await returnToSupplier(s.storeId, id, { batchId: "return-one", lines: [{ productId: s.milk.id, qty: 3 }], author: "Արամ" });
    expect(document).toMatchObject({ kind: "supplier_return", totalAmd: 900, supplier: "Աշտարակ", number: "A-1" });
    expect(await s.stock()).toEqual({ MILK: 8, BREAD: 4 });
    await expect(returnToSupplier(s.storeId, id, { batchId: "return-one", lines: [{ productId: s.milk.id, qty: 3 }] })).rejects.toMatchObject({ message: "already_received" });
    await expect(returnToSupplier(s.storeId, id, { lines: [{ productId: s.milk.id, qty: 8 }] })).rejects.toMatchObject({ message: "return_too_much" });
    await returnToSupplier(s.storeId, id, { lines: [{ productId: s.milk.id, qty: 7 }] });
    expect((await getDelivery(s.storeId, id)).lines.map((l) => [l.qty, l.returnedQty])).toEqual([[10, 10], [4, 0]]);
    expect((await listSuppliers(s.storeId))[0]).toMatchObject({ receivedAmd: 3900, returnedAmd: 3000, debtAmd: 900 });
    await expect(cancelDelivery(s.storeId, id)).rejects.toMatchObject({ message: "has_returns" });
    // возврат виден в обороте и не попадает в журнал приходов и закупки
    const today = { from: TODAY, to: TODAY };
    expect((await stockReport(s.storeId, today)).find((r) => r.sku === "MILK")).toMatchObject({ openingQty: 0, receivedQty: 11, sentBackQty: 10, closingQty: 1 });
    expect((await purchasesReport(s.storeId, today)).suppliers).toEqual([{ supplier: "Աշտարակ", deliveries: 2, totalAmd: 3900 }]);
    expect(await listDeliveries(s.storeId)).toHaveLength(2);
    for (const lines of [[], [{ productId: s.milk.id, qty: 0 }], [{ productId: s.bread.id, qty: 1 }, { productId: s.bread.id, qty: 1 }]]) await expect(returnToSupplier(s.storeId, id, { lines })).rejects.toMatchObject({ message: "invalid_move" });
  });

  it("keeps the card, moves everything to the new name and draws the statement", async () => {
    const s = await shop();
    const card = await saveSupplier(s.storeId, { name: "Ջերմուկ", tin: "01234567", phone: "+374 10 000000", openingAmd: 5000 });
    await s.receive("deliv-one", "Ջերմուկ", "J-1", [{ productId: s.bread.id, qty: 20 }]);
    await paySupplier(s.storeId, card.key, { amountAmd: 4000, method: "bank", paidOn: addDays(TODAY, -40), note: "դեկտեմբեր" }, "Լիլիթ");
    await paySupplier(s.storeId, card.key, { amountAmd: 500, method: "cash" }, "Լիլիթ");
    const renamed = await saveSupplier(s.storeId, { key: card.key, name: "«Ջերմուկ Գրուպ» ՓԲԸ", tin: "01234567", openingAmd: 5000 });
    expect(await listSuppliers(s.storeId)).toMatchObject([{ key: renamed.key, name: "«Ջերմուկ Գրուպ» ՓԲԸ", tin: "01234567", debtAmd: 2500 }]);
    const statement = await supplierStatement(s.storeId, renamed.key, { from: addDays(TODAY, -5), to: TODAY });
    expect(statement).toMatchObject({ openingAmd: 1000, closingAmd: 2500 });
    expect(statement.lines.map((l) => [l.kind, l.plusAmd, l.minusAmd, l.balanceAmd])).toEqual([["receive", 2000, 0, 3000], ["payment", 0, 500, 2500]]);
    // новый приход со старым написанием нового имени попадает туда же
    await s.receive("deliv-two", "ջերմուկ գրուպ ՓԲԸ", "J-2", [{ productId: s.bread.id, qty: 1 }]);
    expect(await listSuppliers(s.storeId)).toHaveLength(1);
    await saveSupplier(s.storeId, { name: "Կոտայք" });
    await expect(saveSupplier(s.storeId, { key: renamed.key, name: "Կոտայք" })).rejects.toMatchObject({ message: "supplier_taken" });
    for (const bad of [{ name: " «» " }, { name: "X", tin: "123" }, { name: "X", openingAmd: Number.NaN }]) await expect(saveSupplier(s.storeId, bad)).rejects.toBeTruthy();
    for (const bad of [{ amountAmd: 0 }, { amountAmd: -5 }, { amountAmd: 5, paidOn: addDays(TODAY, 1) }, { amountAmd: 5, paidOn: "2026-02-30" }]) await expect(paySupplier(s.storeId, renamed.key, { method: "cash", ...bad }, "")).rejects.toBeTruthy();
    await expect(paySupplier(s.storeId, "չկա", { amountAmd: 5, method: "cash" }, "")).rejects.toMatchObject({ message: "not_found" });
  });

  it("shows debts only to those who see the cost price, and lets only the owner and the accountant pay", async () => {
    const [s, other] = [await shop(), await shop()];
    await s.receive("deliv-one", "Աշտարակ", "A-1", [{ productId: s.milk.id, qty: 10 }]);
    const person = async (role: "warehouse" | "manager" | "accountant") => (await addStaff(s.organizationId, s.storeId, { name: role, email: `sup-${role}${seq}@shop.am`, password: "secret1", role })).id;
    const as = (userId: string, role: "owner" | "warehouse" | "manager" | "accountant", body?: object, url = "https://x.test/api/suppliers") =>
      new Request(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${signSession({ userId, organizationId: s.organizationId, storeId: s.storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 })}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const [warehouse, manager, accountant] = [await person("warehouse"), await person("manager"), await person("accountant")];
    const { suppliers } = await (await list(as(warehouse, "warehouse"))).json();
    const pay = { action: "pay", key: suppliers[0].key, amountAmd: 100, method: "cash" };
    expect((await list(as(manager, "manager"))).status).toBe(403);
    expect((await act(as(warehouse, "warehouse", pay))).status).toBe(403);
    expect((await act(as(accountant, "accountant", pay))).status).toBe(200);
    expect((await listSuppliers(s.storeId))[0]!.debtAmd).toBe(2900);
    expect(await listSuppliers(other.storeId)).toEqual([]);
    // кладовщик принимает товар, но оплату приписать не может
    await stockPost(as(warehouse, "warehouse", { type: "receive", batchId: "deliv-two", lines: [{ productId: s.milk.id, qty: 1 }], delivery: { supplier: "Աշտարակ", number: "A-2" }, paid: { amountAmd: 300, method: "cash" } }));
    expect((await listSuppliers(s.storeId))[0]!.debtAmd).toBe(3200);
    const file = await statementFile(as(accountant, "accountant", undefined, `https://x.test/api/suppliers/statement?format=xlsx&locale=ru&key=${encodeURIComponent(suppliers[0].key)}&from=${TODAY}&to=${TODAY}`));
    const xml = strFromU8(unzipSync(new Uint8Array(await file.arrayBuffer()))["xl/worksheets/sheet1.xml"]!);
    for (const part of ["Долг на начало", "Приход · № A-1", "Оплата, наличные", "<v>3200</v>"]) expect(xml).toContain(part);
    await adminDeleteStore(s.storeId, `Sup ${seq - 1}`);
    expect((await listSuppliers(other.storeId)).length).toBe(0);
  });
});
