import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/money/route";
import { POST as UPLOAD } from "../../app/api/money/statement/route";
import { addStaff, applyStockBatch, ingestSyncEvents, pullCatalog, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { addExpense, cancelExpense, decideLines, freshLines, listExpenses, moneyReport, openLines, saveStatement } from "../money";
import { guessKind } from "../money-kinds";
import { columnsReady, guessColumns, readStatement, signedAmount, statementDay } from "../money-statement";
import { addDays, dayOf } from "../period";
import { readXlsx } from "../product-import";
import { moneyRows } from "../report-tables";
import { signSession } from "../session";
import { cancelSupplierPayment, listSuppliers, paySupplier } from "../suppliers";
import { emptyDatabase } from "../types";
import { writeXlsx } from "../xlsx-write";

const TODAY = dayOf(Date.now());
const YESTERDAY = addDays(TODAY, -1);
const month = { from: addDays(TODAY, -30), to: TODAY };
const local = (day: string) => day.split("-").reverse().join(".");

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Money ${n}`, ownerName: "Owner", phone: `0775${String(n).padStart(5, "0")}`, email: `money${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true,
  });
  const { storeId } = reg;
  const milk = await upsertProduct(storeId, { sku: "MILK", nameHy: "Կաթ", nameRu: "Молоко", adgCode: "0401", unit: "հատ", salePriceAmd: 500, costPriceAmd: 300, stockQty: 0 } as never);
  await pullCatalog(storeId);
  const ev = (key: string, eventType: string, payload: Record<string, unknown>) =>
    ({ id: `${storeId}-${key}`, idempotencyKey: key, storeId, terminalId: "till-1", eventType, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0, lastError: null }) as never;
  await ingestSyncEvents(storeId, [ev("open", "SHIFT_OPENED", { shiftId: `${storeId}-sh`, cashierId: reg.user.id, openingCashAmd: 0, openedAt: new Date(Date.now() - 1000).toISOString() })]);
  const sell = (key: string, qty: number) =>
    ingestSyncEvents(storeId, [
      ev(key, "SALE_COMPLETED", {
        receiptId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, totalAmd: qty * 500, cashAmd: qty * 500, cardAmd: 0, createdAt: new Date().toISOString(), fiscal: { rseq: 1, crn: "31000000", fiscal: "F" },
        items: [{ rpid: 0, productId: milk.id, productName: "x", adgCode: "0401", dep: 1, unit: "հատ", qty, unitPriceAmd: 500, discountAmd: 0, lineTotalAmd: qty * 500 }],
      }),
    ]);
  const take = (key: string, amountAmd: number, description: string, isCashIn = false) =>
    ingestSyncEvents(storeId, [ev(key, "CASH_OP_RECORDED", { cashOpId: `${storeId}-${key}`, shiftId: `${storeId}-sh`, isCashIn, amountAmd, description, createdAt: new Date().toISOString() })]);
  const people: Record<string, string> = { owner: reg.user.id };
  const as = async (role: "owner" | "manager" | "accountant" | "cashier" | "warehouse") => {
    people[role] ??= (await addStaff(reg.organizationId, storeId, { name: role, email: `${role}-m${n}@shop.am`, password: "secret1", role })).id;
    return { authorization: `Bearer ${signSession({ userId: people[role]!, organizationId: reg.organizationId, storeId, role, name: role, branchId: null, terminalId: null, exp: Date.now() + 60_000 })}` };
  };
  return { ...reg, milk, sell, take, as };
}

const parse = (rows: string[][]) => {
  const columns = guessColumns(rows);
  return { columns, ...readStatement(rows, columns) };
};

describe("bank statements", () => {
  it("reads amounts and dates the way banks write them", () => {
    expect(["-83 000,00", "83,000.00", "(1 200)", "83000 AMD", "1234.5599999999999", "1.2E7", "500-", "−15,5", "83.000", "0"].map(signedAmount)).toEqual([-83000, 83000, -1200, 83000, 1234.56, 12000000, -500, -15.5, 83000, 0]);
    expect(["", "AMD", "1-2", "12/10"].map(signedAmount)).toEqual([null, null, null, null]);
    expect(["30.12.2026", "30/12/26 14:05", "2026-12-30T00:00:00", "12/30/2026", "46386", "1.2.2026"].map(statementDay)).toEqual(["2026-12-30", "2026-12-30", "2026-12-30", "2026-12-30", "2026-12-30", "2026-02-01"]);
    expect(["", "итого", "31.02.2026", "1500", "123456"].map(statementDay)).toEqual([null, null, null, null, null]);
  });

  it("finds columns in Armenian, Russian and English statements of different shape", () => {
    const hy = parse([
      ["«ԲԱՆԿ» ՓԲԸ"], ["Քաղվածք", "", "01.12.2026 - 30.12.2026"], [],
      ["Ամսաթիվ", "Փաստաթղթի համար", "Թղթակցի հաշիվ", "Ստացող / Վճարող", "Դեբետ", "Կրեդիտ", "Մնացորդ", "Վճարման նպատակ"],
      ["28.12.2026", "101", "1570012345678900", "«Տուն» ՍՊԸ", "150 000,00", "", "850 000,00", "Վարձավճար դեկտեմբեր"],
      ["29.12.2026", "102", "1570099999999900", "Տերմինալ", "", "83 000,00", "933 000,00", "Քարտային գործարքներ"],
      ["Ընդամենը", "", "", "", "150 000,00", "83 000,00", "", ""],
    ]);
    expect(hy.lines).toEqual([{ day: "2026-12-28", amountAmd: 150000, party: "«Տուն» ՍՊԸ", details: "Վարձավճար դեկտեմբեր" }]);
    expect(hy.totals).toEqual({ outCount: 1, outAmd: 150000, inCount: 1, inAmd: 83000, from: "2026-12-28", to: "2026-12-29" });

    // «Сумма» над «Дебет» и «Кредит», а «Счёт дебета» не сумма
    const ru = parse([
      ["Дата", "Счёт дебета", "Сумма", "", "Назначение платежа"],
      ["", "", "Дебет", "Кредит", ""],
      ["27.12.2026", "1111", "5000", "0", "Комиссия за обслуживание"],
      ["27.12.2026", "1111", "0", "7000", "Поступление"],
    ]);
    expect(ru.lines).toEqual([{ day: "2026-12-27", amountAmd: 5000, party: "", details: "Комиссия за обслуживание" }]);

    const en = parse([
      ["Date", "Description", "Amount", "Currency", "Balance"],
      ["12/26/2026", "Fuel", "-9,500.00", "AMD", "100.00"],
      ["12/27/2026", "POS settlement", "20,000.00", "AMD", "20,100.00"],
    ]);
    expect(en.lines).toEqual([{ day: "2026-12-26", amountAmd: 9500, party: "", details: "Fuel" }]);
    expect(en.totals).toMatchObject({ inCount: 1, inAmd: 20000 });
  });

  it("says when it cannot tell the columns instead of guessing", () => {
    const { columns, lines } = parse([["a", "b"], ["28.12.2026", "100"]]);
    expect(columnsReady(columns)).toBe(false);
    expect(lines).toEqual([]);
    expect(readStatement([["a", "b"], ["28.12.2026", "-100"]], { header: 0, day: 0, out: null, in: null, amount: 1, party: null, details: null }).lines).toHaveLength(1);
  });

  it("guesses what the money went on by the words of the payment", () => {
    expect(["Աշխատավարձ դեկտեմբեր", "Վարձավճար", "Միջնորդավճար", "Շրջանառության հարկ", "Аренда за январь", "Электроэнергия", "Возврат займа"].map(guessKind)).toEqual(["salary", "rent", "bank", "taxes", "rent", "utilities", null]);
  });
});

describe("money of the shop", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("counts the net profit: goods cost when sold, write-offs and expenses, but not payments to suppliers", async () => {
    const s = await shop();
    await applyStockBatch(s.storeId, { type: "receive", lines: [{ productId: s.milk.id, qty: 20, costPriceAmd: 300 }], delivery: { supplier: "Աշտարակ", number: "1", date: null }, paid: { amountAmd: 6000, method: "cash" } });
    await s.sell("s1", 10);
    await applyStockBatch(s.storeId, { type: "writeoff", lines: [{ productId: s.milk.id, qty: 1 }] } as never);
    await addExpense(s.storeId, { kind: "rent", amountAmd: 700, method: "bank", day: YESTERDAY }, "Owner");
    await addExpense(s.storeId, { kind: "rent", amountAmd: 100, method: "cash" }, "Owner");
    const wrong = await addExpense(s.storeId, { kind: "other", amountAmd: 99999, method: "cash" }, "Owner");
    await cancelExpense(s.storeId, wrong.id);
    await addExpense(s.storeId, { kind: "ads", amountAmd: 5, method: "cash", day: addDays(TODAY, -40) }, "Owner");

    const report = await moneyReport(s.storeId, month);
    expect(report).toMatchObject({ netAmd: 5000, costAmd: 3000, salesProfitAmd: 2000, writeoffAmd: 300, countLossAmd: 0, expensesAmd: 800, profitAmd: 900, suppliersAmd: 6000, noCostAmd: 0 });
    expect(report.expenses).toEqual([{ kind: "rent", amountAmd: 800 }]);
    // строки расчёта сходятся с итогом
    const rows = moneyRows(report);
    expect(rows.filter((r) => !r.strong).reduce((sum, r) => sum + r.amountAmd, 0)).toBe(rows.at(-1)!.amountAmd);
    expect((await listExpenses(s.storeId, month)).map((e) => e.amountAmd)).toEqual([100, 700]);
  });

  it("refuses an expense without a sum, a kind or from the future", async () => {
    const s = await shop();
    for (const bad of [{ amountAmd: 0 }, { amountAmd: Number.NaN }, { kind: "food" }, { day: addDays(TODAY, 1) }, { method: "gold" }]) {
      await expect(addExpense(s.storeId, { kind: "rent", amountAmd: 100, method: "cash", ...bad } as never, "x")).rejects.toBeTruthy();
    }
    expect(await listExpenses(s.storeId, month)).toEqual([]);
  });

  it("takes a statement twice without doubling it, and two equal payments of one day stay two", async () => {
    const s = await shop();
    const line = { day: YESTERDAY, amountAmd: 1000, party: "Bank", details: "Fee" };
    expect(await saveStatement(s.storeId, [line, line])).toBe(2);
    expect(await freshLines(s.storeId, [line, line, { ...line, day: TODAY }])).toBe(1);
    expect(await saveStatement(s.storeId, [line, line, { ...line, day: TODAY }])).toBe(1);
    // платёж с будущей датой ещё не прошёл
    expect(await saveStatement(s.storeId, [{ ...line, day: addDays(TODAY, 2) }])).toBe(0);
    expect((await openLines(s.storeId)).lines).toHaveLength(3);
  });

  it("turns lines into expenses and supplier payments, remembers the choice and gives the line back when undone", async () => {
    const s = await shop();
    await applyStockBatch(s.storeId, { type: "receive", lines: [{ productId: s.milk.id, qty: 10, costPriceAmd: 300 }], delivery: { supplier: "«Աշտարակ Կաթ» ՓԲԸ", number: "1", date: null } });
    await saveStatement(s.storeId, [
      { day: YESTERDAY, amountAmd: 3000, party: "ԱՇՏԱՐԱԿ ԿԱԹ ՓԲԸ", details: "Ապրանքի դիմաց" },
      { day: YESTERDAY, amountAmd: 50000, party: "Տուն ՍՊԸ", details: "Ըստ պայմանագրի" },
      { day: YESTERDAY, amountAmd: 777, party: "Արամ", details: "Փոխանցում" },
    ]);
    const { lines, suppliers } = await openLines(s.storeId);
    const find = (amount: number) => lines.find((l) => l.amountAmd === amount)!;
    expect(suppliers).toEqual(["«Աշտարակ Կաթ» ՓԲԸ"]);
    expect(find(3000)).toMatchObject({ hint: { to: "supplier", supplier: "«Աշտարակ Կաթ» ՓԲԸ" }, already: null });
    expect(find(50000).hint).toBeNull();

    const decisions = [{ key: find(3000).key, ...find(3000).hint! }, { key: find(50000).key, to: "expense" as const, kind: "rent" as const }, { key: find(777).key, to: "skip" as const }];
    expect(await decideLines(s.storeId, decisions, "Owner")).toBe(3);
    // второе нажатие ничего не удваивает
    expect(await decideLines(s.storeId, decisions, "Owner")).toBe(0);
    expect((await openLines(s.storeId)).lines).toEqual([]);
    expect((await listSuppliers(s.storeId))[0]).toMatchObject({ paidAmd: 3000, debtAmd: 0 });
    const [rent] = await listExpenses(s.storeId, month);
    expect(rent).toMatchObject({ kind: "rent", amountAmd: 50000, method: "bank", day: YESTERDAY, note: "Տուն ՍՊԸ · Ըստ պայմանագրի", author: "Owner" });

    // следующая выписка: про того же получателя программа уже знает
    await saveStatement(s.storeId, [{ day: TODAY, amountAmd: 51000, party: "Տուն ՍՊԸ", details: "Հունվար" }, { day: TODAY, amountAmd: 10, party: "Արամ", details: "x" }]);
    expect((await openLines(s.storeId)).lines.map((l) => l.hint)).toEqual([{ to: "expense", kind: "rent" }, { to: "skip" }]);

    await cancelExpense(s.storeId, rent!.id);
    const paid = (await import("../persistence")).readDb({ store: s.storeId, suppliers: true });
    await cancelSupplierPayment(s.storeId, (await paid).supplierPayments[0]!.id);
    expect((await openLines(s.storeId)).lines.map((l) => l.amountAmd)).toEqual([51000, 10, 50000, 3000]);
  });

  it("warns when the payment was already written by hand", async () => {
    const s = await shop();
    await applyStockBatch(s.storeId, { type: "receive", lines: [{ productId: s.milk.id, qty: 10, costPriceAmd: 300 }], delivery: { supplier: "Աշտարակ", number: "1", date: null } });
    const [supplier] = await listSuppliers(s.storeId);
    await paySupplier(s.storeId, supplier!.key, { amountAmd: 3000, method: "bank", paidOn: YESTERDAY }, "Owner");
    await addExpense(s.storeId, { kind: "rent", amountAmd: 40000, method: "bank", day: YESTERDAY }, "Owner");
    await saveStatement(s.storeId, [{ day: TODAY, amountAmd: 3000, party: "Աշտարակ", details: "" }, { day: TODAY, amountAmd: 40000, party: "Տուն", details: "" }, { day: TODAY, amountAmd: 40001, party: "Տուն", details: "" }]);
    expect((await openLines(s.storeId)).lines.map((l) => [l.amountAmd, l.hint?.to ?? null, l.already])).toEqual([[40001, null, null], [40000, "skip", YESTERDAY], [3000, "skip", YESTERDAY]]);
  });

  it("asks what the cash taken from the till was for", async () => {
    const s = await shop();
    await s.take("c1", 5000, "Такси");
    await s.take("c2", 90000, "Сдал выручку");
    await s.take("c3", 1000, "Размен", true);
    const { lines } = await openLines(s.storeId);
    expect(lines.map((l) => [l.source, l.amountAmd, l.hint])).toEqual([["till", 90000, { to: "skip" }], ["till", 5000, { to: "expense", kind: "transport" }]]);
    expect(await decideLines(s.storeId, lines.map((l) => ({ key: l.key, ...l.hint! })), "Owner")).toBe(2);
    expect((await openLines(s.storeId)).lines).toEqual([]);
    const [taxi] = await listExpenses(s.storeId, month);
    expect(taxi).toMatchObject({ kind: "transport", amountAmd: 5000, method: "cash", note: "Такси" });
    await cancelExpense(s.storeId, taxi!.id);
    expect((await openLines(s.storeId)).lines).toHaveLength(1);
    await expect(decideLines(s.storeId, [{ key: "till:alien", to: "skip" }], "x")).rejects.toThrow("not_found");
  });

  it("is open to the owner and the accountant only, and gives Excel", async () => {
    const s = await shop();
    await addExpense(s.storeId, { kind: "rent", amountAmd: 700, method: "bank", day: YESTERDAY }, "Owner");
    const xlsx = Buffer.from(writeXlsx([{ name: "A", title: [], columns: [{ label: "Дата", kind: "text" }, { label: "Списано", kind: "money" }, { label: "Назначение", kind: "text" }], rows: [[local(YESTERDAY), 1500.5, "Интернет"], [local(TODAY), 200, "Такси"]] }]));
    const upload = async (role: "owner" | "manager" | "accountant" | "cashier" | "warehouse", more: Record<string, string> = {}) => {
      const body = new FormData();
      body.append("file", new File([new Uint8Array(xlsx)], "s.xlsx"));
      for (const [k, v] of Object.entries(more)) body.append(k, v);
      return UPLOAD(new Request("https://x.test/api/money/statement", { method: "POST", headers: await s.as(role), body }));
    };
    const query = `https://x.test/api/money?from=${month.from}&to=${month.to}&locale=ru`;
    for (const role of ["manager", "cashier", "warehouse"] as const) {
      expect((await GET(new Request(query, { headers: await s.as(role) }))).status, role).toBe(403);
      expect((await POST(new Request("https://x.test/api/money", { method: "POST", headers: { ...(await s.as(role)), "content-type": "application/json" }, body: "{}" }))).status, role).toBe(403);
      expect((await upload(role)).status, role).toBe(403);
    }
    const seen = (await (await upload("accountant")).json()) as { ready: boolean; fresh: number; totals: { outAmd: number }; head: string[] };
    expect(seen).toMatchObject({ ready: true, fresh: 2, totals: { outAmd: 1700.5 } });
    // пока не подтвердили, ничего не записано
    expect((await openLines(s.storeId)).lines).toEqual([]);
    expect(await (await upload("accountant", { save: "1" })).json()).toMatchObject({ added: 2 });
    expect((await openLines(s.storeId)).lines.map((l) => l.hint?.kind)).toEqual(["transport", "utilities"]);
    const book = readXlsx(Buffer.from(await (await GET(new Request(`${query}&format=xlsx`, { headers: await s.as("accountant") }))).arrayBuffer()));
    expect(book.flat()).toEqual(expect.arrayContaining(["Чистая прибыль", "Аренда", "-700"]));
    expect((await GET(new Request(`https://x.test/api/money?from=2026-01-01&to=2027-12-31`, { headers: await s.as("owner") }))).status).toBe(400);
  });
});
