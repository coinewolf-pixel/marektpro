import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "../../app/api/einvoices/route";
import { addStaff, applyStockBatch, cancelDelivery, getDelivery, listDeliveries, listProducts, registerStore, upsertProduct } from "../domain";
import { parseEInvoices } from "../einvoice-xml";
import { openEInvoices, receiveEInvoice, type OpenInvoice } from "../einvoices";
import { resetFileStoreForTestsAsync } from "../file-store";
import { readDb } from "../persistence";
import { signSession } from "../session";
import { listSuppliers } from "../suppliers";
import { emptyDatabase } from "../types";

// образцы проверены по invoice.xsd и accdoc.xsd из пакета налоговой
const file = (name: string, buyer: string) => readFileSync(path.join(__dirname, "fixtures", name), "utf8").replaceAll("@BUYER@", buyer);
let seq = 0;

async function shop() {
  const n = ++seq;
  const tin = `7700${String(n).padStart(4, "0")}`;
  const reg = await registerStore({
    storeName: `Inv ${n}`, ownerName: "Արամ", phone: `0776${String(n).padStart(5, "0")}`, email: `inv${n}@shop.am`, password: "secret1", taxRegime: "vat", defaultDep: 1, consent: true, tin,
  } as never);
  const { storeId } = reg;
  const add = (sku: string, nameHy: string, unit = "հատ") => upsertProduct(storeId, { sku, nameHy, nameRu: sku, adgCode: "1905", unit, salePriceAmd: 2900, costPriceAmd: null, stockQty: 0 } as never);
  const [milk, bread, cheese] = [await add("MILK", "Կաթ 1լ"), await add("BREAD", "Հաց մատնաքաշ"), await add("CHEESE", "Պանիր Լոռի", "կգ")];
  const open = async (name = "einvoice-tax.xml", buyer = tin) => openEInvoices(storeId, file(name, buyer));
  const stock = async () => Object.fromEntries((await listProducts(storeId)).map((p) => [p.sku, p.stockQty]));
  /** Ответ человека: товар и сколько его в единице счёта. */
  const accept = (invoice: OpenInvoice, answers: Array<[string | null, number]>, more: object = {}) =>
    receiveEInvoice(storeId, {
      batchId: `inv-${invoice.number}`, supplierTin: invoice.supplierTin, supplierName: invoice.supplierName, number: invoice.number, date: invoice.date,
      lines: invoice.lines.map((line, i) => ({ ...line, productId: answers[i]![0], factor: answers[i]![1] })), ...more,
    });
  return { ...reg, tin, milk, bread, cheese, open, stock, accept };
}

describe("supplier invoices from the tax service", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("reads tax invoices and accounting documents of the official format", () => {
    const [tax, canceled, correction, services] = parseEInvoices(file("einvoice-tax.xml", "77000001"));
    expect(tax).toMatchObject({ number: "Ա0000000101", date: "2026-12-29", supplierTin: "01234567", supplierName: "«ԿԱԹ» ՍՊԸ", buyerTin: "77000001", totalAmd: 26000, problem: null });
    expect(tax!.lines).toEqual([
      { name: "Կաթ «Աշտարակ» 1լ", adgCode: "0401", unit: "տուփ", qty: 2, sumAmd: 23000 },
      { name: "Հաց մատնաքաշ", adgCode: "1905", unit: "հատ", qty: 10, sumAmd: 1800 },
      { name: "Առաքում", adgCode: "", unit: "ծառ.", qty: 1, sumAmd: 1200 },
    ]);
    expect([canceled, correction, services].map((row) => row!.problem)).toEqual(["canceled", "correction", "services"]);
    const [act] = parseEInvoices(file("einvoice-accdoc.xml", "77000001"));
    expect(act).toMatchObject({ number: "Բ000000201", date: "2026-12-30", supplierTin: "07654321", totalAmd: 9900, problem: null });
    expect(act!.lines).toEqual([{ name: "Պանիր Լոռի", adgCode: "0406", unit: "կգ", qty: 4.5, sumAmd: 9900 }]);
  });

  it("takes a date written as midnight in Yerevan for that day, not for the one before", () => {
    const xml = file("einvoice-accdoc.xml", "1").replace("<DeliveryDate>2026-12-30<", "<DeliveryDate>2026-12-29T20:00:00.000Z<");
    expect(parseEInvoices(xml)[0]!.date).toBe("2026-12-30");
  });

  it("refuses what is not an invoice file", () => {
    for (const bad of ["", "hello", "<html/>", "<ExportedData>", '<ExportedData xmlns="x"></ExportedData>', '<!DOCTYPE a [<!ENTITY b "c">]><ExportedData><Invoice/></ExportedData>']) {
      expect(() => parseEInvoices(bad), bad).toThrow("not_einvoice");
    }
  });

  it("puts goods in stock, the exact sum in the debt, and remembers which product is which", async () => {
    const s = await shop();
    const [invoice] = await s.open();
    // хлеб узнали по названию, молоко и доставку показывает человек
    expect(invoice!.lines.map((line) => [line.productId, line.by])).toEqual([[null, null], [s.bread.id, "name"], [null, null]]);
    expect(invoice).toMatchObject({ problem: null, otherBuyer: false, receivedAt: null, supplier: "«ԿԱԹ» ՍՊԸ" });

    await s.accept(invoice!, [[s.milk.id, 12], [s.bread.id, 1], [null, 1]], { paid: { amountAmd: 6000, method: "bank" } });
    expect(await s.stock()).toMatchObject({ MILK: 24, BREAD: 10 });
    const products = await listProducts(s.storeId);
    // 23 000 за 24 штуки: цена округлена, а долг ровно по счёту
    expect(products.find((p) => p.sku === "MILK")!.costPriceAmd).toBe(958.33);
    const [delivery] = await listDeliveries(s.storeId);
    expect(delivery).toMatchObject({ number: "Ա0000000101", invoiceDate: "2026-12-29", totalAmd: 26000, otherAmd: 1200, positions: 2 });
    expect((await getDelivery(s.storeId, delivery!.id)).lines).toHaveLength(2);
    expect((await listSuppliers(s.storeId))[0]).toMatchObject({ name: "«ԿԱԹ» ՍՊԸ", tin: "01234567", receivedAmd: 26000, paidAmd: 6000, debtAmd: 20000 });

    const [again] = await s.open();
    expect(again).toMatchObject({ problem: "received" });
    expect(again!.receivedAt).toBeTruthy();
    expect(again!.lines[0]).toMatchObject({ productId: s.milk.id, factor: 12, by: "memory" });
    await expect(s.accept(again!, [[s.milk.id, 12], [s.bread.id, 1], [null, 1]], { batchId: "another-try" })).rejects.toThrow("invoice_received");
    expect(await s.stock()).toMatchObject({ MILK: 24, BREAD: 10 });
    // приход отменили: счёт можно принять заново
    await cancelDelivery(s.storeId, delivery!.id);
    expect((await s.open())[0]).toMatchObject({ problem: null });
  });

  it("does not take the same invoice again when it was typed by hand before", async () => {
    const s = await shop();
    await applyStockBatch(s.storeId, { type: "receive", lines: [{ productId: s.milk.id, qty: 1, costPriceAmd: 5 }], delivery: { supplier: "Կաթի ֆիրմա", number: "ա 0000000101", date: null } });
    expect((await s.open())[0]!.problem).toBe("received");
  });

  it("joins two lines of one product and works with weight", async () => {
    const s = await shop();
    const [invoice] = await s.open();
    await s.accept(invoice!, [[s.milk.id, 1], [s.milk.id, 1], [null, 1]]);
    const [delivery] = await listDeliveries(s.storeId);
    expect((await getDelivery(s.storeId, delivery!.id)).lines).toEqual([expect.objectContaining({ productId: s.milk.id, qty: 12, costPriceAmd: 2066.67 })]);
    expect(delivery!.totalAmd).toBe(26000);
    const [act] = await s.open("einvoice-accdoc.xml");
    expect(act!.lines[0]).toMatchObject({ productId: s.cheese.id, by: "name" });
    await s.accept(act!, [[s.cheese.id, 1]]);
    expect(await s.stock()).toMatchObject({ CHEESE: 4.5 });
  });

  it("tells whose invoice it is", async () => {
    const s = await shop();
    expect((await s.open("einvoice-tax.xml", "99999999"))[0]).toMatchObject({ otherBuyer: true, problem: null });
    const own = file("einvoice-tax.xml", s.tin).replaceAll("01234567", s.tin);
    expect((await openEInvoices(s.storeId, own))[0]!.problem).toBe("own");
  });

  it("keeps two suppliers with one name apart by their tax number", async () => {
    const s = await shop();
    const [first] = await s.open();
    await s.accept(first!, [[s.milk.id, 12], [s.bread.id, 1], [null, 1]]);
    const twin = file("einvoice-tax.xml", s.tin).replaceAll("01234567", "02222222").replaceAll("0000000101", "0000000901");
    const [second] = await openEInvoices(s.storeId, twin);
    expect(second!.supplier).toBe("«ԿԱԹ» ՍՊԸ (02222222)");
    // связи одного поставщика к другому не относятся
    expect(second!.lines[0]!.by).toBeNull();
    await s.accept(second!, [[s.milk.id, 6], [s.bread.id, 1], [null, 1]]);
    expect((await listSuppliers(s.storeId)).map((row) => row.tin).sort()).toEqual(["01234567", "02222222"]);
    expect((await openEInvoices(s.storeId, twin))[0]!.lines[0]).toMatchObject({ factor: 6, by: "memory" });
  });

  it("refuses broken answers", async () => {
    const s = await shop();
    const [invoice] = await s.open();
    for (const answers of [[[null, 1], [null, 1], [null, 1]], [[s.milk.id, 0], [null, 1], [null, 1]], [["alien-product", 1], [null, 1], [null, 1]]] as Array<Array<[string | null, number]>>) {
      await expect(s.accept(invoice!, answers)).rejects.toBeTruthy();
    }
    expect(await listDeliveries(s.storeId)).toEqual([]);
  });

  it("is open only to those who receive goods and see cost", async () => {
    const s = await shop();
    const send = async (role: "owner" | "manager" | "warehouse" | "cashier" | "accountant") => {
      const userId = role === "owner" ? (await readDb({ store: s.storeId })).users[0]!.id : (await addStaff(s.organizationId, s.storeId, { name: role, email: `${role}${seq}@inv.am`, password: "secret1", role })).id;
      const token = signSession({ userId, organizationId: s.organizationId, storeId: s.storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 });
      const form = new FormData();
      form.append("file", new File([file("einvoice-tax.xml", s.tin)], "a.xml"));
      form.append("file", new File([file("einvoice-tax.xml", s.tin)], "b.xml"));
      return POST(new Request("http://x/api/einvoices", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form }));
    };
    const res = await send("owner");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { invoices: unknown[] }).invoices).toHaveLength(4);
    expect((await send("warehouse")).status).toBe(200);
    for (const role of ["manager", "cashier", "accountant"] as const) expect((await send(role)).status, role).toBe(403);
  });
});
