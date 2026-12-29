import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HDM_OP, buildReturnPayload, buildSalePayload, problemText } from "@marketpro/hdm-protocol";
import { openDatabase, type MarketProDb } from "../main/db";
import { executeFiscalReturn, executeFiscalSale } from "../main/checkout";
import { runBridgeJob } from "../main/bridge-worker";
import { resolveScan } from "../main/runtime";
import { TcpHdmClient } from "../devices/hdm-client";
import { HidKeyboardWedgeScanner } from "../devices/scanner";
import { lineTotalAmd } from "../shared/money";
import type { CartLine } from "../shared/types";
import { FakeHdm, type FakeHdmOptions } from "./fake-hdm";
import { seedTillFixture } from "./helpers";

const GS = "\u001d";
const mark = (serial: string) => `010485000100001321${serial}${GS}93rXpA`;
/** В настоящих кодах бывают кавычки и обратная черта: до ՀԴՄ они доходят без потерь. */
const FIRST = mark('5PoVLi"6\\');
const SECOND = mark("5xK9q&zW");

const opened: MarketProDb[] = [];
const devices: FakeHdm[] = [];
afterEach(async () => {
  while (opened.length) opened.pop()?.close();
  while (devices.length) await devices.pop()?.stop();
});

async function till(options?: FakeHdmOptions) {
  const db = openDatabase({
    dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-emark-")), "till.sqlite"),
    schemaPath: path.resolve(__dirname, "../../db/schema.sql"),
    classifiersDir: path.resolve(__dirname, "../../../../data/classifiers"),
  });
  opened.push(db);
  seedTillFixture(db);
  const card = db.getProduct("milk-1")!;
  db.upsertProduct({ ...card, barcodes: ["4850001000013"] });
  const device = await new FakeHdm(options).start();
  devices.push(device);
  db.saveSettings({ hdmHost: "127.0.0.1", hdmPort: device.port, hdmPassword: "hdm-pass", hdmCashier: 3, hdmPin: "3" });
  const hdm = () => new TcpHdmClient({ host: "127.0.0.1", port: device.port, password: "hdm-pass", cashierId: 3, cashierPin: "3", terminalConfig: { useExtPOS: false }, timeoutMs: 2_000 });
  const milk = (marks: string[] | undefined, qty = marks?.length ?? 1): CartLine => ({ productId: "milk-1", sku: "MILK-1L", nameHy: "Կաթ 1լ", nameRu: "Молоко 1л", adgCode: "0401", dep: 1, unit: "հատ", qty, unitPriceAmd: 520, discountPct: 0, lineTotalAmd: lineTotalAmd(qty, 520, 0), marks });
  const sell = (items: CartLine[]) => executeFiscalSale({ db, cashierId: "cashier-1", hdm: hdm(), input: { items, paymentMethod: "cash", cashAmd: 0, cardAmd: 0, tenderedAmd: 0 } });
  const sent = (op: number) => device.requests.filter((r) => r.op === op);
  return { db, device, hdm, milk, sell, sent };
}

describe("продажа с кодами маркировки", () => {
  it("скан кода находит товар, а код уходит на ՀԴՄ знак в знак", async () => {
    const { db, milk, sell, sent } = await till();
    expect(resolveScan(db, `]d2${FIRST}`)).toMatchObject({ product: { id: "milk-1" }, qty: 1, mark: FIRST });
    const { receipt } = await sell([milk([FIRST, SECOND])]);
    expect(sent(HDM_OP.SALE_RECEIPT)[0]!.body.eMarks).toEqual([FIRST, SECOND]);
    expect(receipt.items[0]!.marks).toEqual([FIRST, SECOND]);
    expect(db.getProduct("milk-1")).toMatchObject({ marked: true, stockQty: 46 });
    expect(db.listProducts().map((p) => [p.id, p.marked])).toEqual(expect.arrayContaining([["milk-1", true], ["bread-1", false]]));
    const event = db.listPendingOutbox().find((e) => e.event_type === "SALE_COMPLETED")!;
    expect(JSON.parse(event.payload_json).items[0].marks).toEqual([FIRST, SECOND]);
  });

  it("в чеке без маркировки поля eMarks нет: для таких магазинов ничего не изменилось", async () => {
    const { milk, sell, sent } = await till();
    await sell([milk(undefined)]);
    expect(sent(HDM_OP.SALE_RECEIPT)[0]!.body).not.toHaveProperty("eMarks");
  });

  it("одну упаковку нельзя продать дважды, и до ՀԴՄ такой чек не доходит", async () => {
    const { device, milk, sell } = await till();
    await sell([milk([FIRST])]);
    const before = device.requests.length;
    await expect(sell([milk([FIRST])])).rejects.toThrow("EMARK_SOLD");
    await expect(sell([milk([SECOND, SECOND])])).rejects.toThrow("EMARK_SOLD");
    await expect(sell([milk(["4850001000013"])])).rejects.toThrow("EMARK_REJECTED");
    expect(device.requests).toHaveLength(before);
  });

  it("когда ՀԴՄ отклонил один из кодов, касса называет именно его и ничего не записывает", async () => {
    const { db, milk, sell, sent } = await till({ badEmarks: [SECOND] });
    const error = await sell([milk([FIRST, SECOND])]).catch((err: Error) => err.message);
    expect(error).toContain("EMARK_REJECTED Կաթ 1լ …K9q&zW");
    expect(problemText("ru", String(error))).toContain("не принял QR-код маркировки");
    expect(sent(HDM_OP.CHECK_EMARK).map((r) => r.body.eMark)).toEqual([FIRST, SECOND]);
    expect(db.listReceipts()).toHaveLength(0);
    expect(db.emarkSoldAt(FIRST)).toBeNull();
    // тот же товар без плохого кода продаётся
    await sell([milk([FIRST], 2)]);
    expect(db.listReceipts()).toHaveLength(1);
  });

  it("связь оборвалась после печати: чек находится, и коды записаны проданными", async () => {
    const { db, device, milk, sell } = await till();
    await sell([milk(undefined)]);
    device.dropAfterPrint = true;
    await sell([milk([FIRST])]);
    expect(db.listReceipts()).toHaveLength(2);
    expect(db.emarkSoldAt(FIRST)).not.toBeNull();
  });
});

describe("возврат по коду упаковки", () => {
  it("чек находится по пачке, на ՀԴՄ уходит её код, и пачку снова можно продать", async () => {
    const { db, hdm, milk, sell, sent } = await till();
    const { receipt } = await sell([milk([FIRST, SECOND])]);
    expect(db.saleByEmark(SECOND)?.id).toBe(receipt.id);
    await executeFiscalReturn({ db, hdm: hdm(), input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 1, marks: [SECOND] }] } });
    expect(sent(HDM_OP.RETURN_RECEIPT)[0]!.body).toMatchObject({ eMarks: [SECOND], returnItemList: [{ rpid: 0, quantity: 1 }] });
    expect(db.saleByEmark(SECOND)).toBeNull();
    expect(db.getReceipt(receipt.id)!.items[0]!.marks).toEqual([FIRST]);
    // остаток чека возвращается со своим кодом, даже если его не перечислили
    await executeFiscalReturn({ db, hdm: hdm(), input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 1 }] } });
    expect(sent(HDM_OP.RETURN_RECEIPT)[1]!.body.eMarks).toEqual([FIRST]);
    await sell([milk([SECOND])]);
    expect(db.emarkSoldAt(SECOND)).not.toBeNull();
  });

  it("чек целиком возвращается вместе со всеми кодами, чужой код не принимается", async () => {
    const { db, hdm, milk, sell, sent } = await till();
    const { receipt } = await sell([milk([FIRST, SECOND])]);
    const back = (marks: string[]) => executeFiscalReturn({ db, hdm: hdm(), input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 1, marks }] } });
    await expect(back([mark("5foreign")])).rejects.toThrow("EMARK_RETURN");
    await expect(back([FIRST, SECOND])).rejects.toThrow("EMARK_RETURN");
    await executeFiscalReturn({ db, hdm: hdm(), input: { originalReceiptId: receipt.id, items: [{ rpid: 0, quantity: 2 }] } });
    const request = sent(HDM_OP.RETURN_RECEIPT)[0]!.body;
    expect(request.eMarks).toEqual([FIRST, SECOND]);
    expect(request).not.toHaveProperty("returnItemList");
  });
});

describe("правила ՀԴՄ и касса в браузере", () => {
  it("код неверной длины или повтор в запрос не попадают", () => {
    const sale = (eMarks: string[]) => buildSalePayload({ seq: 1, paidAmount: 10, paidAmountCard: 0, terminalConfig: { useExtPOS: false }, items: [{ dep: 1, qty: 1, price: 10, productCode: "1", productName: "A", adgCode: "2402", unit: "հատ" }], eMarks });
    expect(sale([FIRST]).payload.eMarks).toEqual([FIRST]);
    expect(sale([]).payload).not.toHaveProperty("eMarks");
    for (const bad of [["short"], [`${FIRST} пробел`], ["x".repeat(111)], [FIRST, FIRST]]) expect(() => sale(bad)).toThrow(/eMark/);
    expect(buildReturnPayload({ seq: 1, crn: "1", returnTicketId: 2, cashAmountForReturn: 0, cardAmountForReturn: 0, whole: true, eMarks: [FIRST] }).payload).toEqual({ seq: 1, crn: "1", returnTicketId: 2, eMarks: [FIRST] });
  });

  it("коды, считанные в браузере, печатает касса магазина", async () => {
    const { db, hdm, sent } = await till();
    const outcome = await runBridgeJob({
      db,
      getHdm: hdm,
      job: { id: "job-1", kind: "sale", userId: "cashier-1", payload: { lines: [{ productId: "milk-1", qty: 1, unitPriceAmd: 520, discountPct: 0, marks: [FIRST] }], paymentMethod: "cash", cashAmd: 520, expectedTotalAmd: 520, partnerTin: null } },
    });
    expect(outcome.ok).toBe(true);
    expect(sent(HDM_OP.SALE_RECEIPT)[0]!.body.eMarks).toEqual([FIRST]);
  });

  it("сканер-клавиатура с армянской раскладкой отдаёт код без потерь", () => {
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    vi.stubGlobal("window", { addEventListener: (type: string, fn: never) => listeners.set(type, fn), removeEventListener: () => undefined, setTimeout });
    const codes: string[] = [];
    const scanner = new HidKeyboardWedgeScanner();
    scanner.setGuard(() => ({ gate: "pos", tab: "pos", activeElement: null }));
    scanner.setFocusTarget(() => ({ focus: () => undefined }) as unknown as HTMLElement);
    scanner.start((code) => codes.push(code));
    const press = (key: string, code: string, more: Record<string, unknown> = {}) => {
      const event = { key, code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: null, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...more };
      listeners.get("keydown")!(event);
      return event;
    };
    for (const char of "0104850001000013215aBc7D") {
      if (/\d/.test(char)) press("ձ", `Digit${char}`);
      else {
        if (char === char.toUpperCase()) press("Shift", "ShiftLeft", { shiftKey: true });
        press("ֆ", `Key${char.toUpperCase()}`, { shiftKey: char === char.toUpperCase() });
      }
    }
    press("Control", "ControlLeft", { ctrlKey: true });
    expect(press("ջ", "BracketRight", { ctrlKey: true }).preventDefault).toHaveBeenCalled();
    for (const char of "93rXpA") press(/\d/.test(char) ? "յ" : "ղ", /\d/.test(char) ? `Digit${char}` : `Key${char.toUpperCase()}`, { shiftKey: /[A-Z]/.test(char) });
    expect(press("Enter", "Enter").stopPropagation).toHaveBeenCalled();
    vi.unstubAllGlobals();
    expect(codes).toEqual([`0104850001000013215aBc7D${GS}93rXpA`]);
  });
});
