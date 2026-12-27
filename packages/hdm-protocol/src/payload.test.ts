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
