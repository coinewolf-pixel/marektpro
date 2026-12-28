import { calculateCashTender, isMixedSplit } from "@marketpro/shared";
import { isValidClassifierCode } from "@marketpro/hdm-protocol";
import {
  HDM_MISSING_FISCAL,
  HDM_NOT_CONFIGURED,
  TcpHdmClient,
  assertConfirmedFiscalResponse,
  isHdmEndpointConfigured,
  type HdmClient,
  type HdmConnectionConfig,
  type HdmFiscalResponse,
} from "../devices/hdm-client.js";
import { cartTotalAmd, lineTotalAmd } from "../shared/money.js";
import type { CartLine, CheckoutInput, CheckoutResult, DesktopSettings } from "../shared/types.js";
import type { MarketProDb } from "./db.js";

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

function normalizeCheckoutItems(items: CartLine[]): CartLine[] {
  return items.map((line) => ({
    ...line,
    lineTotalAmd: lineTotalAmd(line.qty, line.unitPriceAmd, line.discountPct),
  }));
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
  if (input.paymentMethod === "mixed" && (!isMixedSplit(total, cashAmd) || cashAmd + cardAmd !== total)) throw new Error("MIXED_SPLIT");
  if (cashAmd + cardAmd < total) throw new Error("PAYMENT");
  return { cashAmd, cardAmd };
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
  if (!input.items.length) throw new Error("EMPTY_CART");

  const items = normalizeCheckoutItems(input.items);
  assertFiscalLines(items.map((line) => ({ adgCode: line.adgCode, dep: line.dep, productName: line.nameHy })));
  const total = cartTotalAmd(items);
  const { cashAmd, cardAmd } = resolvePaymentAmounts(input, total);

  requireConfiguredHdm(settings);

  const hdm = options.hdm ?? createProductionHdmClient(settings, options.timeoutMs);
  let fiscal: HdmFiscalResponse;
  try {
    const printed = await hdm.printSale({
      paidAmount: cashAmd,
      paidAmountCard: cardAmd,
      cashTendered: input.paymentMethod === "cash" ? input.tenderedAmd || input.cashAmd : undefined,
      partnerTin: input.partnerTin ?? null,
      items: items.map((line) => ({
        dep: line.dep,
        qty: line.qty,
        price: line.unitPriceAmd,
        productCode: (line.sku || line.productId || "").toString().trim().slice(0, 50) || line.adgCode,
        productName: line.nameHy,
        adgCode: line.adgCode,
        unit: line.unit,
        discount: line.discountPct > 0 ? line.discountPct : undefined,
        discountType: line.discountPct > 0 ? 1 : undefined,
      })),
    });
    fiscal = assertConfirmedFiscalResponse({
      rseq: printed.rseq,
      crn: printed.crn,
      fiscal: printed.fiscal,
      total: printed.total,
    });
  } finally {
    await hdm.logout().catch(() => undefined);
  }

  const receipt = db.checkoutSale({
    cashierId,
    items,
    cashAmd,
    cardAmd,
    useExtPOS: settings.useExtPOS,
    fiscal,
    idempotencyKey: options.idempotencyKey,
  });

  const tenderedAmd = input.tenderedAmd || cashAmd;
  const tender = calculateCashTender(cashAmd, tenderedAmd);
  return { receipt, tenderedAmd: tender.tenderedAmd, changeAmd: tender.changeAmd, fiscal };
}
