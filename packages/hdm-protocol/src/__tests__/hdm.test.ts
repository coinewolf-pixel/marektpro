import { describe, expect, it } from "vitest";
import {
  HDM_OP,
  HDM_RECEIPT_MODE,
  buildSalePayload,
  buildReturnPayload,
  calculateRefundSplit,
  HdmPayloadValidationError,
  RefundValidationError,
} from "../index.js";

describe("SRC ՀԴՄ Operation Codes", () => {
  it("keeps Op 6 for printing returns and Op 10 strictly for read-only lookup", () => {
    expect(HDM_OP.SALE_RECEIPT).toBe(4);
    expect(HDM_OP.RETURN_RECEIPT).toBe(6);
    expect(HDM_OP.REPORT).toBe(9);
    expect(HDM_OP.LOOKUP_RETURN).toBe(10);
    expect(HDM_OP.CASH_IN_OUT).toBe(11);
    expect(HDM_OP.RETURN_RECEIPT).not.toBe(HDM_OP.LOOKUP_RETURN);
  });
});

describe("buildSalePayload", () => {
  const validItem = {
    dep: 1,
    qty: 2,
    price: 1395,
    productCode: "000036",
    productName: "Կաթնաշոռ",
    adgCode: "0406",
    unit: "հատ",
  };

  it("prints goods that have no barcode (bread): only name, classifier code, unit, qty, price and dep are needed", () => {
    const cmd = buildSalePayload({
      seq: 5,
      paidAmount: 250,
      paidAmountCard: 0,
      terminalConfig: { useExtPOS: false },
      items: [{ dep: 1, qty: 1, price: 250, productCode: "HAC-01", productName: "Հաց", adgCode: "1905", unit: "հատ" }],
    });
    expect(cmd.payload.items).toHaveLength(1);
    expect(cmd.payload.items![0]).not.toHaveProperty("barcode");
    expect(cmd.payload.items![0]!.adgCode).toBe("1905");
  });

  it("respects terminalConfig.useExtPOS = false even when paidAmountCard > 0", () => {
    const cmd = buildSalePayload({
      seq: 1,
      paidAmount: 0,
      paidAmountCard: 2790,
      terminalConfig: { useExtPOS: false },
      items: [validItem],
    });
    expect(cmd.op).toBe(HDM_OP.SALE_RECEIPT);
    expect(cmd.payload.mode).toBe(HDM_RECEIPT_MODE.ITEMIZED);
    expect(cmd.payload.useExtPOS).toBe(false);
  });

  it("respects terminalConfig.useExtPOS = true when external bank POS is configured", () => {
    const cmd = buildSalePayload({
      seq: 2,
      paidAmount: 0,
      paidAmountCard: 2790,
      terminalConfig: { useExtPOS: true },
      items: [validItem],
    });
    expect(cmd.payload.useExtPOS).toBe(true);
  });

  it("accepts valid ԱԴԳՏ service code (NN.NN) and omits zero discount fields", () => {
    const cmd = buildSalePayload({
      seq: 3,
      paidAmount: 1000,
      paidAmountCard: 0,
      terminalConfig: { useExtPOS: false },
      items: [{ ...validItem, adgCode: "47.11", discount: 0 }],
    });
    expect(cmd.payload.items![0]?.adgCode).toBe("47.11");
    expect("discount" in (cmd.payload.items![0] ?? {})).toBe(false);
  });

  it("builds an advance without goods and refuses everything the device would not take", () => {
    const base = { seq: 5, paidAmount: 5000, paidAmountCard: 0, prepayment: true, terminalConfig: { useExtPOS: false }, items: [] };
    expect(buildSalePayload(base).payload).toMatchObject({ mode: 3, items: [], paidAmount: 5000, partialAmount: 0, prePaymentAmount: 0 });
    expect(buildSalePayload({ ...base, nullItems: true }).payload.items).toBeNull();
    expect(buildSalePayload(base).payload).not.toHaveProperty("eMarks");
    for (const wrong of [{ paidAmount: 0 }, { items: [validItem] }, { prePaymentAmount: 100 }, { eMarks: ["0104850001234563215abc"] }]) expect(() => buildSalePayload({ ...base, ...wrong }), JSON.stringify(wrong)).toThrow();
  });

  it("rejects items with missing or invalid ԱՏԳ ԱԱ code", () => {
    expect(() =>
      buildSalePayload({
        seq: 4,
        paidAmount: 1000,
        paidAmountCard: 0,
        terminalConfig: { useExtPOS: false },
        items: [{ ...validItem, adgCode: "" }],
      })
    ).toThrow(HdmPayloadValidationError);

    expect(() =>
      buildSalePayload({
        seq: 5,
        paidAmount: 1000,
        paidAmountCard: 0,
        terminalConfig: { useExtPOS: false },
        items: [{ ...validItem, adgCode: "040" }],
      })
    ).toThrow(HdmPayloadValidationError);
  });

  it("rejects items with invalid tax department (dep <= 0)", () => {
    expect(() =>
      buildSalePayload({
        seq: 6,
        paidAmount: 1000,
        paidAmountCard: 0,
        terminalConfig: { useExtPOS: false },
        items: [{ ...validItem, dep: 0 }],
      })
    ).toThrow(HdmPayloadValidationError);
  });
});

describe("buildReturnPayload", () => {
  it("always emits Op 6 (RETURN_RECEIPT), never Op 10 (LOOKUP_RETURN)", () => {
    const cmd = buildReturnPayload({
      seq: 10,
      crn: "31008940",
      returnTicketId: 205,
      cashAmountForReturn: 600,
      cardAmountForReturn: 400,
      returnItemList: [{ rpid: 0, quantity: 1 }],
    });
    expect(cmd.op).toBe(HDM_OP.RETURN_RECEIPT);
    expect(cmd.op).toBe(6);
    expect(cmd.payload.cashAmountForReturn).toBe(600);
    expect(cmd.payload.cardAmountForReturn).toBe(400);
  });
});

describe("calculateRefundSplit", () => {
  it("handles pure cash and pure card refunds", () => {
    expect(calculateRefundSplit({ cashPaid: 5000, cardPaid: 0 }, 2000)).toEqual({
      cashAmountForReturn: 2000,
      cardAmountForReturn: 0,
    });
    expect(calculateRefundSplit({ cashPaid: 0, cardPaid: 5000 }, 2000)).toEqual({
      cashAmountForReturn: 0,
      cardAmountForReturn: 2000,
    });
  });

  it("splits mixed-payment refunds proportionally instead of dumping into cash", () => {
    const split = calculateRefundSplit({ cashPaid: 3000, cardPaid: 7000 }, 1000);
    expect(split).toEqual({ cashAmountForReturn: 300, cardAmountForReturn: 700 });
  });

  it("caps explicit method preference by remaining refundable channel balance", () => {
    const split = calculateRefundSplit({ cashPaid: 1000, cardPaid: 4000 }, 2500, "cash");
    expect(split).toEqual({ cashAmountForReturn: 1000, cardAmountForReturn: 1500 });
  });

  it("respects prior partial refunds and rejects over-refunding", () => {
    const split = calculateRefundSplit(
      { cashPaid: 2000, cardPaid: 3000, alreadyRefundedCash: 1500, alreadyRefundedCard: 500 },
      3000
    );
    expect(split).toEqual({ cashAmountForReturn: 500, cardAmountForReturn: 2500 });

    expect(() =>
      calculateRefundSplit(
        { cashPaid: 2000, cardPaid: 3000, alreadyRefundedCash: 1500, alreadyRefundedCard: 500 },
        3001
      )
    ).toThrow(RefundValidationError);
  });
});
