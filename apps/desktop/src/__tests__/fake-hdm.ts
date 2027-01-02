import net from "node:net";
import { HDM_OP } from "@marketpro/hdm-protocol";
import { roundMoney } from "@marketpro/shared";
import { buildResponseHeader, decrypt3Des, derivePasswordKey, encrypt3Des, parseRequestHeader } from "../devices/hdm-client";

const SESSION_KEY = Buffer.alloc(24, 7);
export const FAKE_CRN = "31008940";

interface FakeReceipt {
  rseq: number;
  type: "sale" | "return";
  total: number;
  cash: number;
  card: number;
  partial: number;
  /** Зачтённый аванс. */
  prepaid?: number;
  items: Array<{ name: string; qty: number; total: number; code?: string; adg?: string; dep?: number; unit?: string; price?: number; rpid?: number }>;
  returnOf?: number;
  /** Вид продажи, если это не обычный чек: предоплата. */
  saleType?: string;
  /** Как аппарат называет время: секунды или миллисекунды. */
  time?: number;
  marks?: string[];
}

export interface FakeHdmOptions {
  /** Аппарат, который отказывает наличным кодом 188 и принимает их только как частичную оплату. */
  rejectCash?: boolean;
  firstRseq?: number;
  /** Содержимое возвратов этот аппарат по Op 10 не показывает (код 182). */
  hideReturns?: boolean;
  /** Коды маркировки, которых нет в системе E-Mark. */
  badEmarks?: string[];
  /** Аванс с пустым списком товаров этот аппарат не принимает (187), нужен null. */
  wantsNullItems?: boolean;
  /** Настоящий аппарат держит одно соединение: пока оно открыто, второму отказывает. */
  oneConnection?: boolean;
}

/**
 * ՀԴՄ по руководству КГД v0.7.3: сам считает итог до сотых, проверяет длину названий, знаки после запятой
 * и суммы оплаты, помнит свои чеки. Неверный запрос получает тот же код отказа, что и у настоящего аппарата.
 */
export class FakeHdm {
  readonly receipts: FakeReceipt[] = [];
  readonly requests: Array<{ op: number; body: Record<string, any>; code: number }> = [];
  port = 0;
  /** На любой вопрос о чеке аппарат отвечает этим кодом. */
  lookupCode = 0;
  /** Следующий чек напечатается, а связь оборвётся до ответа. */
  dropAfterPrint = false;
  /** Связь оборвётся до печати. */
  dropBeforePrint = false;
  private server: net.Server;
  private sockets = new Set<net.Socket>();

  constructor(private readonly options: FakeHdmOptions = {}) {
    this.server = net.createServer((socket) => this.serve(socket));
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Чек, пробитый прямо на аппарате: программа о нём не знает. */
  punch(receipt: Partial<FakeReceipt> & Pick<FakeReceipt, "total">): number {
    const rseq = receipt.rseq ?? this.next();
    this.receipts.push({ type: "sale", cash: receipt.total - (receipt.card ?? 0), card: 0, partial: 0, items: [], time: Math.floor(Date.now() / 1000), ...receipt, rseq });
    return rseq;
  }

  get sales() {
    return this.receipts.filter((r) => r.type === "sale" && r.saleType !== "3");
  }

  private serve(socket: net.Socket): void {
    if (this.options.oneConnection && this.sockets.size > 0) {
      socket.on("error", () => undefined);
      socket.destroy();
      return;
    }
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => undefined);
    let buf = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length < 12) return;
      const { op, length } = parseRequestHeader(buf.subarray(0, 12));
      if (buf.length < 12 + length) return;
      const key = op === HDM_OP.LOGIN || op === HDM_OP.LIST ? derivePasswordKey("hdm-pass") : SESSION_KEY;
      const body = length ? (JSON.parse(decrypt3Des(buf.subarray(12, 12 + length), key).toString("utf8")) as Record<string, any>) : {};
      buf = buf.subarray(12 + length);
      if (this.dropBeforePrint && (op === HDM_OP.SALE_RECEIPT || op === HDM_OP.RETURN_RECEIPT)) {
        this.dropBeforePrint = false;
        socket.destroy();
        return;
      }
      const answer = this.answer(op, body);
      this.requests.push({ op, body, code: typeof answer === "number" ? answer : 200 });
      if (this.dropAfterPrint && typeof answer !== "number" && (op === HDM_OP.SALE_RECEIPT || op === HDM_OP.RETURN_RECEIPT)) {
        this.dropAfterPrint = false;
        socket.destroy();
        return;
      }
      if (typeof answer === "number") {
        socket.write(buildResponseHeader(answer, 0));
        return;
      }
      const encrypted = encrypt3Des(Buffer.from(JSON.stringify(answer), "utf8"), key);
      socket.write(Buffer.concat([buildResponseHeader(200, encrypted.length), encrypted]));
    });
  }

  /** §4.5.4: длина 29–110, ASCII 33–126 и GS. */
  private refuseEmarks(codes: unknown): number | null {
    if (codes === undefined) return null;
    if (!Array.isArray(codes) || codes.length === 0) return 195;
    return codes.every((code) => /^[\u001d\u0021-\u007e]{29,110}$/.test(code) && !this.options.badEmarks?.includes(code)) ? null : 195;
  }

  private answer(op: number, body: Record<string, any>): Record<string, unknown> | number {
    if (op === HDM_OP.LOGIN) return { key: SESSION_KEY.toString("base64") };
    if (op === HDM_OP.CHECK_EMARK) return this.refuseEmarks([body.eMark]) ?? {};
    if (op === HDM_OP.SALE_RECEIPT) return this.refuseEmarks(body.eMarks) ?? this.sale(body);
    if (op === HDM_OP.RETURN_RECEIPT) return this.refuseEmarks(body.eMarks) ?? this.giveBack(body);
    if (op === HDM_OP.LOOKUP_RETURN) {
      const found = this.receipts.find((r) => r.rseq === Number(body.receiptId));
      if (this.lookupCode) return this.lookupCode;
      if (!found || body.crn !== FAKE_CRN) return 174;
      if (found.type === "return" && this.options.hideReturns) return 182;
      return { rseq: found.rseq, ta: String(found.total), cash: String(found.cash), card: String(found.card), ppa: String(found.partial), ppu: String(found.prepaid ?? 0), saleType: found.saleType ?? (found.type === "return" ? "2" : "0"), ref: String(found.returnOf ?? 0), time: found.time ?? 1_798_000_000,
        ...(found.marks ? { eMarks: found.marks } : {}),
        // §4.5.6: у чека без товаров totals пустой, числа приходят строками
        totals: found.items.length === 0 ? null : found.items.map((item, i) => ({ rpid: String(item.rpid ?? i), gc: item.code ?? "", gn: item.name, qty: String(item.qty), p: String(item.price ?? item.total / item.qty), mu: item.unit ?? "հատ", adg: item.adg ?? null, did: String(item.dep ?? 1), tt: String(item.total) })) };
    }
    return {};
  }

  private sale(body: Record<string, any>): Record<string, unknown> | number {
    const cents = (n: number, digits: number) => Math.abs(n * 10 ** digits - Math.round(n * 10 ** digits)) < 1e-6;
    if (body.mode === 3) {
      if (body.eMarks) return 194;
      if (Array.isArray(body.items) ? body.items.length > 0 || this.options.wantsNullItems : body.items !== null) return 187;
      const { paidAmount: cash, paidAmountCard: card = 0 } = body;
      const total = roundMoney(cash + card);
      if (!(total > 0) || body.partialAmount || body.prePaymentAmount) return 186;
      if (![cash, card].every((n) => cents(n, 2))) return 189;
      const receipt: FakeReceipt = { rseq: this.next(), type: "sale", saleType: "3", total, cash, card, partial: 0, items: [] };
      this.receipts.push(receipt);
      return { rseq: receipt.rseq, crn: FAKE_CRN, fiscal: String(90000000 + receipt.rseq), total, change: 0 };
    }
    if (body.mode !== 2) return 105;
    let total = 0;
    const items: FakeReceipt["items"] = [];
    for (const item of body.items) {
      if (!item.productName || item.productName.length > 50) return 162;
      if (!item.productCode || item.productCode.length > 50) return 161;
      if (!cents(item.qty, 3)) return 159;
      if (!cents(item.price, 2)) return 171;
      const exact = item.qty * item.price;
      let line = roundMoney(exact);
      if (item.discount !== undefined) {
        if (!(item.discount > 0) || !cents(item.discount, 2)) return 160;
        if (item.discountType === 1) line = roundMoney(exact - (exact * item.discount) / 100);
        else if (item.discountType === 2) line = roundMoney((item.price - item.discount) * item.qty);
        else if (item.discountType === 4) line = roundMoney(exact - item.discount);
        else return 173;
      }
      total = roundMoney(total + line);
      items.push({ name: item.productName, qty: item.qty, total: line, code: item.productCode, adg: item.adgCode, dep: item.dep, unit: item.unit, price: item.price });
    }
    const { paidAmount: cash, paidAmountCard: card = 0, partialAmount: partial = 0, prePaymentAmount: prepaid = 0 } = body;
    if (prepaid > total) return 186;
    if (this.options.rejectCash && cash > 0) return 188;
    if (![cash, card, partial, prepaid].every((n) => cents(n, 2))) return 189;
    if (roundMoney(card + prepaid) > total) return 167;
    if (roundMoney(cash + card + partial + prepaid) < total) return 152;
    if (roundMoney(card + prepaid) === total && cash > 0) return 168;
    const receipt: FakeReceipt = { rseq: this.next(), type: "sale", total, cash: roundMoney(total - card - partial - prepaid), card, partial, prepaid, items };
    this.receipts.push(receipt);
    return { rseq: receipt.rseq, crn: FAKE_CRN, fiscal: String(90000000 + receipt.rseq), total, change: roundMoney(cash + card + partial + prepaid - total) };
  }

  private giveBack(body: Record<string, any>): Record<string, unknown> | number {
    const sale = this.receipts.find((r) => r.rseq === Number(body.returnTicketId));
    if (!sale || body.crn !== FAKE_CRN) return 174;
    if (sale.type === "return") return 182;
    const before = this.receipts.filter((r) => r.returnOf === sale.rseq);
    const whole = !body.returnItemList;
    if (whole && before.length > 0) return 158;
    if (sale.partial > 0 && !whole) return 179;
    let total = sale.total;
    let { cash, card } = sale;
    let prepaid = sale.prepaid ?? 0;
    if (!whole) {
      total = 0;
      for (const row of body.returnItemList) {
        const item = sale.items[row.rpid];
        if (!item || row.quantity > item.qty) return 181;
        total = roundMoney(total + (item.total * row.quantity) / item.qty);
      }
      cash = body.cashAmountForReturn;
      card = body.cardAmountForReturn;
      prepaid = body.prePaymentAmountForReturn ?? 0;
      const back = (key: "cash" | "card" | "prepaid") => before.reduce((sum, r) => sum + (r[key] ?? 0), 0);
      if (prepaid > roundMoney((sale.prepaid ?? 0) - back("prepaid"))) return 184;
      if (cash > roundMoney(sale.cash - back("cash")) || card > roundMoney(sale.card - back("card"))) return 180;
      // последняя часть забирает накопленные сотые
      if (Math.abs(cash + card + prepaid - total) > 0.011 * body.returnItemList.length + 1e-9) return 178;
      total = roundMoney(cash + card + prepaid);
    }
    const receipt: FakeReceipt = { rseq: this.next(), type: "return", total, cash, card, prepaid, partial: 0, items: [], returnOf: sale.rseq };
    this.receipts.push(receipt);
    return { rseq: receipt.rseq, crn: FAKE_CRN, fiscal: String(90000000 + receipt.rseq), total, change: 0 };
  }

  private next(): number {
    return (this.receipts.at(-1)?.rseq ?? (this.options.firstRseq ?? 100)) + 1;
  }
}
