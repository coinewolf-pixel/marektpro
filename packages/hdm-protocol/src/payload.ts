import { HDM_OP, HDM_RECEIPT_MODE } from "./constants.js";

/** 4-digit ԱՏԳ ԱԱ goods code (e.g. '0406') OR NN.NN ԱԴԳՏ service code (e.g. '56.21'). */
const ATG_AA_REGEX = /^\d{4}$/;
const ADGT_SERVICE_REGEX = /^\d{2}\.\d{2}$/;

export class HdmPayloadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HdmPayloadValidationError";
  }
}

export function isValidClassifierCode(code: string): boolean {
  const trimmed = code.trim();
  return ATG_AA_REGEX.test(trimmed) || ADGT_SERVICE_REGEX.test(trimmed);
}

export interface HdmTerminalConfig {
  /**
   * false = built-in ՀԴՄ card reader processes cashless payments;
   * true  = external bank POS terminal already approved the card payment.
   * MUST come from terminal/store settings — never hardcoded from card amount.
   */
  useExtPOS: boolean;
}

export interface SaleLineItemInput {
  dep: number;
  qty: number;
  price: number;
  productCode: string;
  productName: string;
  adgCode: string;
  unit: string;
  discount?: number;
  discountType?: 1 | 2;
}

export interface BuildSalePayloadInput {
  seq: number;
  paidAmount: number;
  paidAmountCard: number;
  partialAmount?: number;
  prePaymentAmount?: number;
  partnerTin?: string | null;
  terminalConfig: HdmTerminalConfig;
  items: SaleLineItemInput[];
  /**
   * Wire-format variant. Devices differ in how strictly they parse optional fields;
   * the client retries the next variant when a device answers 188 (bad amounts, nothing is printed).
   * 0 = full (spec sample minus rrn/terminalId/PaymentSystem), 1 = omit zero partial/prepayment,
   * 2 = full + explicit null PaymentSystem/rrn/terminalId, 3 = both.
   */
  wireVariant?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
  /** Cash actually handed over by the customer (may exceed the bill); used by variant 4 only. */
  cashTendered?: number;
  /** Наличные как partialAmount (paidAmount=0). Только по явной настройке для аппаратов, отклоняющих paidAmount кодом 188. */
  cashAsPartial?: boolean;
}

/** 4 = paidAmount is the tendered cash (device computes change); 5 = no paidAmountCard key when it is 0. */
/**
 * 6 = cash-only receipt with useExtPOS=true. The official SRC manual shows cash-only samples with
 * useExtPOS=true; for a receipt without any cashless amount the flag carries no payment meaning,
 * but a device whose internal card program is enabled may reject the receipt (188) otherwise.
 */
/**
 * 7 = variant 0 and 8 = variant 6, but numbers are written with a decimal point (200.0) like the
 * official manual samples; the caller serializes them with `toDecimalJson`.
 */
/** 9 = variant 6 + explicit null PaymentSystem/rrn/terminalId; 10 = the same with decimal-point numbers. */
/**
 * 11/12 = cash-only receipt with useExtPOS=true and rrn/terminalId present (empty / zero-filled).
 * The manual lists them next to useExtPOS=true; with a zero cashless amount they carry no payment data.
 */
/**
 * ТОЛЬКО ДЛЯ ДИАГНОСТИКИ (кнопка в настройках): простой чек (mode 1) наличными на 1 AMD.
 * Для розничных продаж запрещён (закон: только детализированный чек, mode 2).
 */
export function buildDiagnosticSimpleCashPayload(seq: number, dep: number, amountAmd: number) {
  return {
    op: HDM_OP.SALE_RECEIPT,
    payload: {
      seq,
      mode: HDM_RECEIPT_MODE.SIMPLE_LEGACY,
      paidAmount: amountAmd,
      paidAmountCard: 0,
      partialAmount: 0,
      prePaymentAmount: 0,
      useExtPOS: false,
      partnerTin: null,
      dep,
    },
  };
}

/**
 * ТОЛЬКО ДЛЯ ДИАГНОСТИКИ: набор форматов наличного чека (mode 2) на 1 позицию 100 AMD.
 * Аппарат при отказе (188) ничего не печатает, поэтому безопасно прогнать все по очереди;
 * первый принятый напечатает один настоящий чек. В обычных продажах не используется.
 */
export function buildCashProbePayloads(
  firstSeq: number,
  dep: number,
  adgCode: string,
  unit: string
): Array<{ label: string; payload: Record<string, unknown> }> {
  const item = { dep, qty: 1, price: 100, productCode: adgCode, productName: "Test", adgCode, unit };
  const mk = (seq: number, extra: Record<string, unknown> = {}, itemOverride?: Record<string, unknown>, drop: string[] = []) => {
    const p: Record<string, unknown> = {
      seq,
      mode: 2,
      paidAmount: 100,
      paidAmountCard: 0,
      partialAmount: 0,
      prePaymentAmount: 0,
      useExtPOS: false,
      partnerTin: null,
      items: [{ ...item, ...(itemOverride ?? {}) }],
      ...extra,
    };
    for (const k of drop) delete p[k];
    return p;
  };
  const list: Array<{ label: string; build: (seq: number) => Record<string, unknown> }> = [
    { label: "top-dep", build: (s) => mk(s, { dep }) },
    // partial-as-cash принят аппаратом, но печатается как «Փոխհատուցում», а не «Կանխիկ»: исключён из перебора
    { label: "x100", build: (s) => mk(s, { paidAmount: 10000 }) },
    { label: "str-100", build: (s) => mk(s, { paidAmount: "100" }) },
    { label: "str-100.00", build: (s) => mk(s, { paidAmount: "100.00" }) },
    { label: "cashAmount-alias", build: (s) => mk(s, { cashAmount: 100 }) },
    { label: "paidAmountCash-alias", build: (s) => mk(s, { paidAmountCash: 100 }) },
    { label: "no-productCode", build: (s) => mk(s, {}, undefined, []) },
    { label: "top-dep+ext", build: (s) => mk(s, { dep, useExtPOS: true }) },
    { label: "minimal", build: (s) => mk(s, {}, undefined, ["partialAmount", "prePaymentAmount", "paidAmountCard", "partnerTin"]) },
    { label: "cash-in-card-system", build: (s) => mk(s, { PaymentSystem: 1 }) },
    { label: "eMarks-null", build: (s) => mk(s, { eMarks: null }) },
    { label: "eMarks-empty", build: (s) => mk(s, { eMarks: [] }) },
    { label: "eMarks-null+top-dep", build: (s) => mk(s, { eMarks: null, dep }) },
    { label: "paid-eq-partial", build: (s) => mk(s, { partialAmount: 100 }) },
    { label: "PaymentSystem-0", build: (s) => mk(s, { PaymentSystem: 0 }) },
    { label: "partnerTin-empty", build: (s) => mk(s, { partnerTin: "" }) },
    { label: "no-useExtPOS", build: (s) => mk(s, {}, undefined, ["useExtPOS"]) },
  ];
  return list.map((entry, i) => {
    const payload = entry.build(firstSeq + i);
    if (entry.label === "no-productCode") {
      payload.items = [{ dep, qty: 1, price: 100, productName: "Test", adgCode, unit }];
    }
    return { label: entry.label, payload };
  });
}

export const SALE_WIRE_VARIANTS = [0, 7, 6, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5] as const;

const DECIMAL_KEYS = new Set(["paidAmount", "paidAmountCard", "partialAmount", "prePaymentAmount", "price", "qty"]);

/** JSON where the listed numeric fields always carry a decimal point (200 -> 200.0). */
export function toDecimalJson(payload: unknown): string {
  const marked = JSON.stringify(payload, (key, value) =>
    typeof value === "number" && DECIMAL_KEYS.has(key) && Number.isFinite(value) ? `__DEC__${value}` : value
  );
  return marked.replace(/"__DEC__(-?[0-9.eE+-]+)"/g, (_m, num: string) => (/[.eE]/.test(num) ? num : `${num}.0`));
}

export interface HdmSaleItemWire {
  dep: number;
  qty: number;
  price: number;
  productCode: string;
  productName: string;
  adgCode: string;
  unit: string;
  discount?: number;
  discountType?: 1 | 2;
}

export interface HdmSalePayload {
  seq: number;
  mode: typeof HDM_RECEIPT_MODE.ITEMIZED;
  paidAmount: number;
  paidAmountCard?: number;
  partialAmount?: number;
  prePaymentAmount?: number;
  useExtPOS: boolean;
  partnerTin: string | null;
  PaymentSystem?: number | null;
  rrn?: string | null;
  terminalId?: string | null;
  items: HdmSaleItemWire[];
}

export interface HdmCommand<Op extends number, Payload> {
  op: Op;
  payload: Payload;
}

export function buildSalePayload(
  input: BuildSalePayloadInput
): HdmCommand<typeof HDM_OP.SALE_RECEIPT, HdmSalePayload> {
  if (!Number.isInteger(input.seq) || input.seq <= 0) {
    throw new HdmPayloadValidationError("seq must be a positive integer");
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new HdmPayloadValidationError("Sale receipt must contain at least one item");
  }
  if (input.paidAmount < 0 || input.paidAmountCard < 0) {
    throw new HdmPayloadValidationError("Payment amounts must be >= 0");
  }
  if (input.partnerTin && !/^\d{8}$/.test(input.partnerTin)) {
    throw new HdmPayloadValidationError("partnerTin must be an 8-digit TIN or null");
  }

  const items: HdmSaleItemWire[] = input.items.map((item, idx) => {
    if (!Number.isInteger(item.dep) || item.dep <= 0) {
      throw new HdmPayloadValidationError(`Item #${idx + 1} (${item.productName}): invalid tax department (dep)`);
    }
    if (!item.adgCode || !isValidClassifierCode(item.adgCode)) {
      throw new HdmPayloadValidationError(
        `Item #${idx + 1} (${item.productName}): missing or invalid ԱՏԳ ԱԱ / ԱԴԳՏ code '${item.adgCode ?? ""}'`
      );
    }
    if (!item.productName.trim()) {
      throw new HdmPayloadValidationError(`Item #${idx + 1}: productName is required`);
    }
    if (!item.unit.trim()) {
      throw new HdmPayloadValidationError(`Item #${idx + 1} (${item.productName}): unit is required`);
    }
    if (!Number.isFinite(item.qty) || item.qty <= 0) {
      throw new HdmPayloadValidationError(`Item #${idx + 1} (${item.productName}): qty must be > 0`);
    }
    if (!Number.isFinite(item.price) || item.price < 0) {
      throw new HdmPayloadValidationError(`Item #${idx + 1} (${item.productName}): price must be >= 0`);
    }

    const wire: HdmSaleItemWire = {
      dep: item.dep,
      qty: item.qty,
      price: item.price,
      productCode: item.productCode.trim(),
      productName: item.productName.trim(),
      adgCode: item.adgCode.trim(),
      unit: item.unit.trim(),
    };

    // SRC rule: never send discount fields with value 0
    if (item.discount !== undefined && item.discount > 0) {
      wire.discount = item.discount;
      wire.discountType = item.discountType ?? 1;
    }

    return wire;
  });

  const rawVariant = input.wireVariant ?? 0;
  const variant = rawVariant === 7 ? 0 : rawVariant >= 8 && rawVariant <= 12 ? 6 : rawVariant;
  const partial = input.partialAmount ?? 0;
  const prepaid = input.prePaymentAmount ?? 0;
  const compact = variant === 1 || variant === 3 || variant === 5;
  const withNulls = variant === 2 || variant === 3 || rawVariant === 9 || rawVariant === 10;
  const payload: HdmSalePayload = {
    seq: input.seq,
    mode: HDM_RECEIPT_MODE.ITEMIZED,
    paidAmount:
      variant === 4 && input.paidAmountCard === 0 && (input.cashTendered ?? 0) > input.paidAmount
        ? (input.cashTendered as number)
        : input.paidAmount,
    paidAmountCard: input.paidAmountCard,
    useExtPOS: variant === 6 && input.paidAmountCard === 0 ? true : input.terminalConfig.useExtPOS,
    partnerTin: input.partnerTin ?? null,
    items,
  };
  if (input.cashAsPartial && input.paidAmount > 0) {
    payload.partialAmount = (input.partialAmount ?? 0) + input.paidAmount;
    payload.paidAmount = 0;
  } else if (variant === 5 && input.paidAmountCard === 0) delete payload.paidAmountCard;
  if (!input.cashAsPartial && (!compact || partial > 0)) payload.partialAmount = partial;
  if (!compact || prepaid > 0) payload.prePaymentAmount = prepaid;
  if (rawVariant === 11) {
    payload.rrn = "";
    payload.terminalId = "";
  } else if (rawVariant === 12) {
    payload.rrn = "000000000000";
    payload.terminalId = "00000000";
  }
  if (withNulls) {
    payload.PaymentSystem = null;
    payload.rrn = null;
    payload.terminalId = null;
  }
  return { op: HDM_OP.SALE_RECEIPT, payload };
}

export interface ReturnItemInput {
  rpid: number;
  quantity: number;
}

export interface BuildReturnPayloadInput {
  seq: number;
  crn: string;
  returnTicketId: number;
  cashAmountForReturn: number;
  cardAmountForReturn: number;
  prePaymentAmountForReturn?: number;
  returnItemList?: ReturnItemInput[];
}

export interface HdmReturnPayload {
  seq: number;
  crn: string;
  returnTicketId: number;
  cashAmountForReturn: number;
  cardAmountForReturn: number;
  prePaymentAmountForReturn: number;
  returnItemList?: ReturnItemInput[];
}

/**
 * Builds the SRC Op 6 (RETURN_RECEIPT) payload to register and print a return receipt.
 * Always targets HDM_OP.RETURN_RECEIPT (6), NEVER HDM_OP.LOOKUP_RETURN (10).
 */
export function buildReturnPayload(
  input: BuildReturnPayloadInput
): HdmCommand<typeof HDM_OP.RETURN_RECEIPT, HdmReturnPayload> {
  if (!Number.isInteger(input.seq) || input.seq <= 0) {
    throw new HdmPayloadValidationError("seq must be a positive integer");
  }
  if (!input.crn.trim()) {
    throw new HdmPayloadValidationError("crn (HDM registration number) is required");
  }
  if (!Number.isInteger(input.returnTicketId) || input.returnTicketId <= 0) {
    throw new HdmPayloadValidationError("returnTicketId must be a positive integer");
  }
  if (input.cashAmountForReturn < 0 || input.cardAmountForReturn < 0) {
    throw new HdmPayloadValidationError("Return amounts must be >= 0");
  }
  if (input.cashAmountForReturn === 0 && input.cardAmountForReturn === 0 && !(input.prePaymentAmountForReturn && input.prePaymentAmountForReturn > 0)) {
    throw new HdmPayloadValidationError("Total return amount must be > 0");
  }

  const payload: HdmReturnPayload = {
    seq: input.seq,
    crn: input.crn.trim(),
    returnTicketId: input.returnTicketId,
    cashAmountForReturn: input.cashAmountForReturn,
    cardAmountForReturn: input.cardAmountForReturn,
    prePaymentAmountForReturn: input.prePaymentAmountForReturn ?? 0,
  };

  if (input.returnItemList && input.returnItemList.length > 0) {
    for (const row of input.returnItemList) {
      if (!Number.isInteger(row.rpid) || row.rpid < 0) {
        throw new HdmPayloadValidationError("returnItemList rpid must be an integer >= 0");
      }
      if (!Number.isFinite(row.quantity) || row.quantity <= 0) {
        throw new HdmPayloadValidationError("returnItemList quantity must be > 0");
      }
    }
    payload.returnItemList = input.returnItemList;
  }

  return {
    op: HDM_OP.RETURN_RECEIPT,
    payload,
  };
}
