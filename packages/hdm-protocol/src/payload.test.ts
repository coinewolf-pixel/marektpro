import { describe, expect, it } from "vitest";
import { buildSalePayload } from "./payload.js";

const base = {
  seq: 1,
  paidAmount: 200,
  paidAmountCard: 0,
  terminalConfig: { useExtPOS: false },
  items: [
    { dep: 1, qty: 2, price: 100, productCode: "A1", productName: "Cable", adgCode: "8544", unit: "pcs" },
  ],
};

describe("buildSalePayload wire variants", () => {
  it("variant 0 sends zero partial/prepayment, no extra null keys", () => {
    const p = buildSalePayload(base).payload;
    expect(p.partialAmount).toBe(0);
    expect(p.prePaymentAmount).toBe(0);
    expect("rrn" in p).toBe(false);
  });
  it("variant 1 omits zero partial/prepayment", () => {
    const p = buildSalePayload({ ...base, wireVariant: 1 }).payload;
    expect("partialAmount" in p).toBe(false);
    expect("prePaymentAmount" in p).toBe(false);
  });
  it("variant 2 adds explicit null PaymentSystem/rrn/terminalId", () => {
    const p = buildSalePayload({ ...base, wireVariant: 2 }).payload;
    expect(p.PaymentSystem).toBeNull();
    expect(p.rrn).toBeNull();
    expect(p.terminalId).toBeNull();
    expect(p.partialAmount).toBe(0);
  });
  it("variant 3 combines both and keeps non-zero partials", () => {
    const p = buildSalePayload({ ...base, wireVariant: 3, partialAmount: 5 }).payload;
    expect(p.partialAmount).toBe(5);
    expect("prePaymentAmount" in p).toBe(false);
    expect(p.rrn).toBeNull();
  });
});

describe("buildSalePayload cash variants", () => {
  const cash = {
    seq: 1,
    paidAmount: 200,
    paidAmountCard: 0,
    cashTendered: 500,
    terminalConfig: { useExtPOS: false },
    items: [{ dep: 1, qty: 2, price: 100, productCode: "A1", productName: "Cable", adgCode: "8544", unit: "pcs" }],
  };
  it("variant 4 sends tendered cash", () => {
    expect(buildSalePayload({ ...cash, wireVariant: 4 }).payload.paidAmount).toBe(500);
  });
  it("variant 4 never touches card payments", () => {
    expect(buildSalePayload({ ...cash, paidAmountCard: 200, paidAmount: 0, wireVariant: 4 }).payload.paidAmount).toBe(0);
  });
  it("variant 5 drops zero paidAmountCard", () => {
    expect("paidAmountCard" in buildSalePayload({ ...cash, wireVariant: 5 }).payload).toBe(false);
  });
});

describe("buildSalePayload variant 6", () => {
  const b = {
    seq: 1, paidAmount: 200, paidAmountCard: 0, terminalConfig: { useExtPOS: false },
    items: [{ dep: 1, qty: 2, price: 100, productCode: "A1", productName: "Cable", adgCode: "8544", unit: "pcs" }],
  };
  it("sets useExtPOS only for cash-only receipts", () => {
    expect(buildSalePayload({ ...b, wireVariant: 6 }).payload.useExtPOS).toBe(true);
    expect(buildSalePayload({ ...b, paidAmount: 0, paidAmountCard: 200, wireVariant: 6 }).payload.useExtPOS).toBe(false);
    expect(buildSalePayload(b).payload.useExtPOS).toBe(false);
  });
});

import { toDecimalJson } from "./payload.js";
describe("toDecimalJson", () => {
  it("writes amounts with a decimal point", () => {
    const json = toDecimalJson({ seq: 3, paidAmount: 200, paidAmountCard: 0, items: [{ qty: 2, price: 100.5, dep: 1 }] });
    expect(json).toContain('"paidAmount":200.0');
    expect(json).toContain('"paidAmountCard":0.0');
    expect(json).toContain('"qty":2.0');
    expect(json).toContain('"price":100.5');
    expect(json).toContain('"seq":3');
    expect(json).toContain('"dep":1');
  });
});

describe("cashAsPartial", () => {
  it("moves cash into partialAmount and zeroes paidAmount only when enabled", () => {
    const base = {
      seq: 1,
      paidAmount: 100,
      paidAmountCard: 0,
      terminalConfig: { useExtPOS: false },
      items: [{ dep: 1, qty: 1, price: 100, productCode: "1", productName: "T", adgCode: "8544", unit: "հատ" }],
    };
    const off = buildSalePayload(base).payload;
    expect(off.paidAmount).toBe(100);
    const on = buildSalePayload({ ...base, cashAsPartial: true }).payload;
    expect(on.paidAmount).toBe(0);
    expect(on.partialAmount).toBe(100);
  });
});
