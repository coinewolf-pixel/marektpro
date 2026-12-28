import { describe, expect, it } from "vitest";
import {
  addBanknote,
  applyTenderKey,
  calculateCashTender,
  cashDueForPayment,
  effectiveTenderedAmd,
  fiscalPaymentSplit,
  formatAmdAmount,
  isMixedSplit,
  parseTenderInput,
} from "../cash-tender.js";

describe("Cash tendered and change calculator", () => {
  it("returns 1000 change when the receipt is 19200 and the customer tenders 20200", () => {
    expect(calculateCashTender(19200, 20200)).toEqual({
      cashDueAmd: 19200,
      tenderedAmd: 20200,
      changeAmd: 1000,
      remainingAmd: 0,
      status: "change",
    });
  });

  it("returns 4200 remaining when the receipt is 19200 and the customer tenders 15000", () => {
    expect(calculateCashTender(19200, 15000)).toEqual({
      cashDueAmd: 19200,
      tenderedAmd: 15000,
      changeAmd: 0,
      remainingAmd: 4200,
      status: "short",
    });
  });

  it("returns zero change and zero remaining for an exact payment", () => {
    expect(calculateCashTender(19200, 19200)).toEqual({
      cashDueAmd: 19200,
      tenderedAmd: 19200,
      changeAmd: 0,
      remainingAmd: 0,
      status: "exact",
    });
  });

  it("shows a neutral empty state when nothing has been tendered", () => {
    expect(calculateCashTender(19200, 0)).toEqual({
      cashDueAmd: 19200,
      tenderedAmd: 0,
      changeAmd: 0,
      remainingAmd: 0,
      status: "empty",
    });
  });

  it("calculates mixed-payment change against the cash portion only", () => {
    const cashDue = cashDueForPayment("mixed", 19200, 10000);
    expect(cashDue).toBe(10000);
    expect(calculateCashTender(cashDue, 12000)).toMatchObject({
      changeAmd: 2000,
      remainingAmd: 0,
      status: "change",
    });
  });

  it("treats a payment as mixed only when both cash and card get a share", () => {
    expect(isMixedSplit(100, 50)).toBe(true);
    expect(isMixedSplit(100, 0)).toBe(false);
    expect(isMixedSplit(100, 100)).toBe(false);
    expect(isMixedSplit(100, 500)).toBe(false);
  });

  it("keeps fiscal cashAmd equal to the receipt cash due, never the overpaid tender", () => {
    expect(fiscalPaymentSplit("cash", 19200, 0)).toEqual({ cashAmd: 19200, cardAmd: 0, idramAmd: 0 });
    expect(fiscalPaymentSplit("mixed", 19200, 10000)).toEqual({ cashAmd: 10000, cardAmd: 9200, idramAmd: 0 });
    expect(effectiveTenderedAmd(20200, 19200)).toBe(20200);
    expect(effectiveTenderedAmd(0, 19200)).toBe(19200);
  });
});

describe("Tender numpad and banknote helpers", () => {
  it("builds an arbitrary tendered amount from numpad keys including 00 and backspace", () => {
    let value = "";
    for (const key of ["2", "0", "2", "00"]) value = applyTenderKey(value, key);
    expect(value).toBe("20200");
    expect(parseTenderInput(value)).toBe(20200);
    expect(applyTenderKey(value, "⌫")).toBe("2020");
    expect(applyTenderKey("20200", "C")).toBe("");
  });

  it("adds Armenian banknotes and formats dram amounts with thousand spaces", () => {
    expect(addBanknote(20000, 200)).toBe(20200);
    expect(addBanknote(0, 500)).toBe(500);
    expect(formatAmdAmount(19200)).toBe("19 200");
    expect(formatAmdAmount(1000)).toBe("1 000");
  });
});
