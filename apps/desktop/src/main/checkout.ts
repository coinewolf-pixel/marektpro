import { orderPaid, type DiscountLine, type OrderDraft, type ShopOrder, calculateCashTender, discountProblem, emarkTail, fiscalDiscount, isMixedSplit, parseEmark, roundMoney, salesAllowed, trimMarks } from "@marketpro/shared";
import { hdmErrorCode, isValidClassifierCode } from "@marketpro/hdm-protocol";
import {
  HDM_MISSING_FISCAL,
  HDM_NOT_CONFIGURED,
  TcpHdmClient,
  assertConfirmedFiscalResponse,
  isHdmEndpointConfigured,
  type HdmClient,
  type HdmConnectionConfig,
} from "../devices/hdm-client.js";
import { cartTotalAmd, lineTotalAmd } from "../shared/money.js";
import type { AdvanceInput, DebtPayment, OrderAnswer, CartLine, CheckoutInput, CheckoutResult, DesktopSettings, ReceiptRecord, ReturnInput } from "../shared/types.js";
import type { MarketProDb } from "./db.js";
import { printAndRecord } from "./fiscal.js";

export { HDM_MISSING_FISCAL, HDM_NOT_CONFIGURED };

export function assertFiscalLines(items: Array<{ adgCode: string; dep: number; productName: string }>): void {
  for (const item of items) {
    if (!isValidClassifierCode(item.adgCode) || !Number.isInteger(item.dep) || item.dep <= 0) {
      throw new Error("MISSING_ATG");
    }
  }
}

export function hdmConfigFromSettings(settings: DesktopSettings, timeoutMs?: number): HdmConnectionConfig {
  return {
    host: settings.hdmHost.trim(),
    port: settings.hdmPort,
    password: settings.hdmPassword,
    cashierId: settings.hdmCashier,
    cashierPin: settings.hdmPin,
    terminalConfig: { useExtPOS: settings.useExtPOS },
    cashViaPartial: Boolean(settings.cashViaPartial),
    timeoutMs,
  };
}

export function createProductionHdmClient(settings: DesktopSettings, timeoutMs?: number): HdmClient {
  if (!isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort)) {
    throw new Error(HDM_NOT_CONFIGURED);
  }
  return new TcpHdmClient(hdmConfigFromSettings(settings, timeoutMs));
}

export function requireConfiguredHdm(settings: DesktopSettings): void {
  if (!isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort)) {
    throw new Error(HDM_NOT_CONFIGURED);
  }
}

/** Цена и скидка остаются теми, что видел покупатель; код ԱՏԳ, отдел и название берём из карточки: их могли исправить. */
function normalizeCheckoutItems(db: MarketProDb, items: CartLine[]): CartLine[] {
  return items.map((line) => {
    const card = db.getProduct(line.productId);
    return {
      ...line,
      ...(card ? { adgCode: card.adgCode, dep: card.dep, nameHy: card.nameHy, unit: card.unit, sku: card.sku } : {}),
      lineTotalAmd: lineTotalAmd(line.qty, line.unitPriceAmd, line.discountPct),
      marks: trimMarks(line.marks, line.qty),
    };
  });
}

/** Коды маркировки чека. Повтор или уже проданный код останавливаем до печати: ՀԴՄ продаёт каждый код один раз. */
function emarksOf(db: MarketProDb, items: CartLine[]): string[] {
  const codes = items.flatMap((line) => line.marks ?? []);
  for (const [index, code] of codes.entries()) {
    if (parseEmark(code)?.code !== code) throw new Error(`EMARK_REJECTED …${emarkTail(code)}`);
    if (codes.indexOf(code) !== index || db.emarkSoldAt(code)) throw new Error(`EMARK_SOLD …${emarkTail(code)}`);
  }
  return codes;
}

/** ՀԴՄ отклонил чек из-за кода маркировки: называем товар и конец кода, чтобы кассир убрал именно его. */
async function namedEmarkError(hdm: HdmClient, items: CartLine[], error: unknown): Promise<unknown> {
  const code = error instanceof Error ? hdmErrorCode(error.message) : null;
  if (code !== 195 && code !== 196) return error;
  const all = items.flatMap((line) => (line.marks ?? []).map((mark) => ({ mark, name: line.nameHy })));
  const bad = all.length === 1 ? 0 : await hdm.findBadEmark?.(all.map((row) => row.mark)).catch(() => -1);
  const row = all[bad ?? -1];
  return row ? new Error(`EMARK_REJECTED ${row.name} …${emarkTail(row.mark)} (response code ${code})`) : error;
}

function resolvePaymentAmounts(input: CheckoutInput, total: number): { cashAmd: number; cardAmd: number; creditAmd: number } {
  if (input.paymentMethod === "credit") {
    const creditAmd = roundMoney(Number(input.creditAmd));
    if (!(creditAmd > 0) || creditAmd > total) throw new Error("PAYMENT");
    return { cashAmd: roundMoney(total - creditAmd), cardAmd: 0, creditAmd };
  }
  let cashAmd = input.cashAmd;
  let cardAmd = input.cardAmd;
  if (input.paymentMethod === "cash") {
    cashAmd = total;
    cardAmd = 0;
  } else if (input.paymentMethod === "card" || input.paymentMethod === "idram") {
    cashAmd = 0;
    cardAmd = total;
  }
  // без проверки пустая наличная часть списала бы с карты весь чек
  if (input.paymentMethod === "mixed" && (!isMixedSplit(total, cashAmd) || roundMoney(cashAmd + cardAmd) !== total)) throw new Error("MIXED_SPLIT");
  if (roundMoney(cashAmd + cardAmd) < total) throw new Error("PAYMENT");
  return { cashAmd: roundMoney(cashAmd), cardAmd: roundMoney(cardAmd), creditAmd: 0 };
}

export async function executeFiscalSale(options: {
  db: MarketProDb;
  cashierId: string;
  input: CheckoutInput;
  hdm?: HdmClient;
  timeoutMs?: number;
  idempotencyKey?: string;
}): Promise<CheckoutResult> {
  const { db, cashierId, input } = options;
  const settings = db.getSettings();
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  if (!salesAllowed(db.getAccess())) throw new Error("ACCESS_CLOSED");
  if (!input.items.length) throw new Error("EMPTY_CART");

  // после печати чек обязан записаться, поэтому товар без карточки останавливаем до неё
  if (input.items.some((line) => !db.getProduct(line.productId))) throw new Error("PRODUCT_NOT_SYNCED");
  const items = normalizeCheckoutItems(db, input.items);
  assertFiscalLines(items.map((line) => ({ adgCode: line.adgCode, dep: line.dep, productName: line.nameHy })));
  const order = input.orderId ? openOrder(db, input.orderId) : null;
  assertDiscounts(db, cashierId, items, order);
  const total = cartTotalAmd(items);
  const prepaidAmd = order ? orderPaid(order) : 0;
  // лишний аванс зачесть некуда: его сначала возвращают чеком или добавляют товар
  if (prepaidAmd > total) throw new Error("ORDER_OVERPAID");
  const { cashAmd, cardAmd, creditAmd } = resolvePaymentAmounts(input, roundMoney(total - prepaidAmd));
  const customerId = input.customerId ?? order?.customerId ?? null;
  if (creditAmd > 0) assertCredit(db, customerId, creditAmd);

  const eMarks = emarksOf(db, items);

  requireConfiguredHdm(settings);

  const hdm = options.hdm ?? createProductionHdmClient(settings, options.timeoutMs);
  const { receipt, fiscal } = await printAndRecord({
    db,
    hdm,
    totalAmd: total,
    job: { kind: "sale", payload: { items, cashAmd, cardAmd, useExtPOS: settings.useExtPOS, cashierId, idempotencyKey: options.idempotencyKey, customerId, ...(order ? { orderId: order.id, prepaidAmd } : {}), ...(creditAmd > 0 ? { creditAmd } : {}) } },
    print: async () => {
      const printed = await hdm.printSale({
        ...(eMarks.length > 0 ? { eMarks } : {}),
        paidAmount: cashAmd,
        paidAmountCard: cardAmd,
        // неоплаченная часть идёт там же, где зачтённый аванс: чек «Կանխավճար» на неё напечатают, когда заплатят
        ...(prepaidAmd + creditAmd > 0 ? { prePaymentAmount: roundMoney(prepaidAmd + creditAmd) } : {}),
        cashTendered: input.paymentMethod === "cash" ? input.tenderedAmd || input.cashAmd : undefined,
        partnerTin: input.partnerTin ?? null,
        items: items.map((line) => ({
          dep: line.dep,
          qty: line.qty,
          price: line.unitPriceAmd,
          productCode: (line.sku || line.productId || "").toString().trim() || line.adgCode,
          productName: line.nameHy,
          adgCode: line.adgCode,
          unit: line.unit,
          ...fiscalDiscount(line.qty, line.unitPriceAmd, line.discountPct),
        })),
      }).catch(async (error: unknown) => {
        throw await namedEmarkError(hdm, items, error);
      });
      return { ...assertConfirmedFiscalResponse({ ...printed }), cashAsPartial: printed.cashAsPartial };
    },
  }).finally(() => hdm.logout().catch(() => undefined));

  const tenderedAmd = input.tenderedAmd || cashAmd;
  const tender = calculateCashTender(cashAmd, tenderedAmd);
  return { receipt, tenderedAmd: tender.tenderedAmd, changeAmd: tender.changeAmd, fiscal };
}

export async function executeFiscalReturn(options: { db: MarketProDb; input: ReturnInput; hdm: HdmClient }): Promise<ReceiptRecord> {
  const { db, input, hdm } = options;
  const settings = db.getSettings();
  // всё, что может помешать записать возврат, проверяем до печати
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  requireConfiguredHdm(settings);
  const { original, split, creditBack, returnItems, refundAmount, whole } = db.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
  if (!original.hdmCrn || !original.hdmRseq) throw new Error("RETURN_NO_FISCAL");
  const crn = original.hdmCrn;
  const rseq = original.hdmRseq;
  const eMarks = returnItems.flatMap((item) => item.marks ?? []);
  const prepaid = roundMoney(original.prepaidAmd + creditBack);
  const { receipt } = await printAndRecord({
    db,
    hdm,
    totalAmd: refundAmount,
    job: { kind: "return", payload: { ...input, useExtPOS: settings.useExtPOS } },
    print: () =>
      hdm.printReturn({
        crn,
        returnTicketId: rseq,
        cashAmountForReturn: split.cashAmountForReturn,
        cardAmountForReturn: split.cardAmountForReturn,
        ...(prepaid > 0 ? { prePaymentAmountForReturn: prepaid } : {}),
        returnItemList: whole ? undefined : returnItems.map((item) => ({ rpid: item.rpid, quantity: item.quantity })),
        whole,
        ...(eMarks.length > 0 ? { eMarks } : {}),
      }),
  }).finally(() => hdm.logout().catch(() => undefined));
  return receipt;
}

/** Скидку сверх своей нормы кассир дать не может, кроме той, о которой в заказе уже договорились. */
function assertDiscounts(db: MarketProDb, cashierId: string, lines: Array<DiscountLine & { nameHy: string }>, order: ShopOrder | null): void {
  const cashier = db.getUser(cashierId)?.role === "cashier";
  const { cashierMax } = db.discounts();
  for (const line of lines) {
    const agreed = order?.lines.find((l) => l.productId === line.productId)?.discountPct ?? 0;
    const problem = discountProblem(line, db.getProduct(line.productId)?.adgCode ?? "", { cashier, cashierMax: Math.max(cashierMax, agreed) });
    if (problem) throw new Error(`${problem} ${line.nameHy}`);
  }
}

export function saveOrder(db: MarketProDb, user: { id: string; nameHy: string }, draft: OrderDraft): ShopOrder {
  assertDiscounts(db, user.id, Array.isArray(draft.lines) ? draft.lines : [], draft.id ? db.getOrder(draft.id) : null);
  return db.saveOrder(draft, user.nameHy);
}

/** Долг разрешает владелец: лимит стоит в карте покупателя. */
function assertCredit(db: MarketProDb, customerId: string | null, creditAmd: number): void {
  const limit = db.discounts().customers.find((c) => c.id === customerId)?.creditLimitAmd ?? 0;
  if (!customerId || limit <= 0) throw new Error("CREDIT_OFF");
  if (roundMoney((db.orders().debts[customerId] ?? 0) + creditAmd) > limit) throw new Error("CREDIT_LIMIT");
}

function openOrder(db: MarketProDb, id: string): ShopOrder {
  const order = db.getOrder(id);
  if (order?.status !== "open") throw new Error("ORDER_CLOSED");
  return order;
}

/** Аванс за заказ: чек «Կանխավճար» печатается сразу, как взяли деньги (правила применения ՀԴՄ, постановление 1976-Ն). */
export async function executeAdvance(options: { db: MarketProDb; cashierId: string; input: AdvanceInput; hdm: HdmClient }): Promise<OrderAnswer> {
  const { db, input } = options;
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  if (!salesAllowed(db.getAccess())) throw new Error("ACCESS_CLOSED");
  const order = openOrder(db, input.orderId);
  const amount = roundMoney(Number(input.amountAmd));
  if (!(amount > 0) || roundMoney(orderPaid(order) + amount) > order.totalAmd) throw new Error("ADVANCE_AMOUNT");
  const receipt = await printMoney({ ...options, orderId: order.id, customerId: order.customerId, method: input.method, amount });
  return { order: db.getOrder(order.id)!, receipt };
}

/** Чек «Կանխավճար»: деньги без товара. */
async function printMoney(options: { db: MarketProDb; cashierId: string; hdm: HdmClient; orderId: string | null; customerId: string | null; method: "cash" | "card"; amount: number }): Promise<ReceiptRecord> {
  const { db, hdm, amount, orderId, customerId } = options;
  const settings = db.getSettings();
  requireConfiguredHdm(settings);
  const cashAmd = options.method === "cash" ? amount : 0;
  const cardAmd = roundMoney(amount - cashAmd);
  const { receipt } = await printAndRecord({
    db, hdm, totalAmd: amount,
    job: { kind: "advance", payload: { orderId, customerId, cashAmd, cardAmd, useExtPOS: settings.useExtPOS, cashierId: options.cashierId } },
    print: async () => assertConfirmedFiscalResponse({ ...(await hdm.printSale({ prepayment: true, paidAmount: cashAmd, paidAmountCard: cardAmd, items: [] })) }),
  }).finally(() => hdm.logout().catch(() => undefined));
  return receipt;
}

/** Покупатель платит долг. Закрытая подписка этому не мешает: деньги его, и вернуть их магазину он вправе. */
export async function payDebt(options: { db: MarketProDb; cashierId: string; input: DebtPayment; hdm: HdmClient }): Promise<ReceiptRecord> {
  const { db, input } = options;
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  const customerId = String(input.customerId);
  const amount = roundMoney(Number(input.amountAmd));
  if (!(amount > 0) || amount > (db.orders().debts[customerId] ?? 0)) throw new Error("CREDIT_AMOUNT");
  return printMoney({ ...options, orderId: null, customerId, method: input.method, amount });
}

/** Оплату долга приняли по ошибке: чек возвращают целиком, долг становится прежним. */
export async function returnDebtPayment(options: { db: MarketProDb; receiptId: string; hdm: HdmClient }): Promise<ReceiptRecord> {
  const { db, hdm } = options;
  const settings = db.getSettings();
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  const paid = db.getReceipt(options.receiptId);
  if (paid?.type !== "advance" || paid.orderId || !paid.hdmCrn || !paid.hdmRseq) throw new Error("RETURN_NO_FISCAL");
  if (db.isAdvanceReturned(paid.id)) throw new Error("CREDIT_RETURNED");
  requireConfiguredHdm(settings);
  const { cashAmd, cardAmd, hdmCrn: crn, hdmRseq: returnTicketId } = paid;
  return printAndRecord({
    db, hdm, totalAmd: paid.totalAmd,
    job: { kind: "advance_return", payload: { orderId: null, customerId: paid.customerId, receiptId: paid.id, cashAmd, cardAmd, useExtPOS: settings.useExtPOS } },
    print: () => hdm.printReturn({ crn, returnTicketId, cashAmountForReturn: cashAmd, cardAmountForReturn: cardAmd, whole: true }),
  }).then((done) => done.receipt).finally(() => hdm.logout().catch(() => undefined));
}

/** Возвращает авансы заказа по одному: у каждого свой чек. Оборвётся на втором, первый уже записан. */
export async function returnAdvances(options: { db: MarketProDb; orderId: string; hdm: HdmClient }): Promise<OrderAnswer> {
  const { db, hdm } = options;
  const settings = db.getSettings();
  if (!db.getOpenShift()) throw new Error("SHIFT_CLOSED");
  requireConfiguredHdm(settings);
  let receipt: ReceiptRecord | undefined;
  try {
    const { advances, customerId } = openOrder(db, options.orderId);
    for (const advance of advances) {
      const { cashAmd, cardAmd, receiptId } = advance;
      receipt = (await printAndRecord({
        db, hdm, totalAmd: roundMoney(cashAmd + cardAmd),
        job: { kind: "advance_return", payload: { orderId: options.orderId, customerId, receiptId, cashAmd, cardAmd, useExtPOS: settings.useExtPOS } },
        print: () => hdm.printReturn({ crn: advance.crn, returnTicketId: advance.rseq, cashAmountForReturn: cashAmd, cardAmountForReturn: cardAmd, whole: true }),
      })).receipt;
    }
  } finally {
    await hdm.logout().catch(() => undefined);
  }
  return { order: db.getOrder(options.orderId)!, receipt };
}

/** Самый дешёвый настоящий чек: видно, что ՀԴՄ печатает и как на бумаге назван вид оплаты. */
export const TEST_RECEIPT_AMD = 10;

export async function printTestReceipt(db: MarketProDb, hdm: HdmClient): Promise<{ rseq: number; crn: string; cashAsPartial: boolean }> {
  requireConfiguredHdm(db.getSettings());
  // код и отдел берём у товара магазина: их аппарат точно знает
  const sample = db.listProducts().find((product) => isValidClassifierCode(product.adgCode) && product.dep > 0);
  const printed = await hdm
    .printSale({
      paidAmount: TEST_RECEIPT_AMD,
      paidAmountCard: 0,
      items: [{ dep: sample?.dep ?? 1, qty: 1, price: TEST_RECEIPT_AMD, productCode: "TEST", productName: "MarketPro Թեստ", adgCode: sample?.adgCode ?? "8544", unit: "հատ" }],
    })
    .finally(() => hdm.logout().catch(() => undefined));
  db.setMeta("lastRseq", `${printed.crn}:${printed.rseq}`);
  return { rseq: printed.rseq, crn: printed.crn, cashAsPartial: Boolean(printed.cashAsPartial) };
}

export async function returnTestReceipt(db: MarketProDb, hdm: HdmClient, receipt: { rseq: number; crn: string }): Promise<number> {
  const printed = await hdm
    .printReturn({ crn: receipt.crn, returnTicketId: receipt.rseq, cashAmountForReturn: TEST_RECEIPT_AMD, cardAmountForReturn: 0, whole: true })
    .finally(() => hdm.logout().catch(() => undefined));
  db.setMeta("lastRseq", `${printed.crn}:${printed.rseq}`);
  return printed.rseq;
}
