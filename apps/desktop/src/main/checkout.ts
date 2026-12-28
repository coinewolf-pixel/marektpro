import { calculateCashTender, fiscalDiscount, isMixedSplit, roundMoney, salesAllowed } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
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
import type { CartLine, CheckoutInput, CheckoutResult, DesktopSettings, ReceiptRecord, ReturnInput } from "../shared/types.js";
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
    };
  });
}

function resolvePaymentAmounts(input: CheckoutInput, total: number): { cashAmd: number; cardAmd: number } {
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
  return { cashAmd: roundMoney(cashAmd), cardAmd: roundMoney(cardAmd) };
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
  const total = cartTotalAmd(items);
  const { cashAmd, cardAmd } = resolvePaymentAmounts(input, total);

  requireConfiguredHdm(settings);

  const hdm = options.hdm ?? createProductionHdmClient(settings, options.timeoutMs);
  const { receipt, fiscal } = await printAndRecord({
    db,
    hdm,
    totalAmd: total,
    job: { kind: "sale", payload: { items, cashAmd, cardAmd, useExtPOS: settings.useExtPOS, cashierId, idempotencyKey: options.idempotencyKey } },
    print: async () => {
      const printed = await hdm.printSale({
        paidAmount: cashAmd,
        paidAmountCard: cardAmd,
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
  const { original, split, returnItems, refundAmount, whole } = db.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
  if (!original.hdmCrn || !original.hdmRseq) throw new Error("RETURN_NO_FISCAL");
  const crn = original.hdmCrn;
  const rseq = original.hdmRseq;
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
        returnItemList: whole ? undefined : returnItems.map((item) => ({ rpid: item.rpid, quantity: item.quantity })),
        whole,
      }),
  }).finally(() => hdm.logout().catch(() => undefined));
  return receipt;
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
