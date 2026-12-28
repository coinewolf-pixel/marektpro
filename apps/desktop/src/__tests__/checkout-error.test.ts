import { describe, expect, it } from "vitest";
import { localizeCheckoutError } from "../shared/pos-checkout.js";

const copy = { shiftClosed: "SHIFT", hdmNotConfigured: "NC", hdmMissingFiscal: "MF", failedPrefix: "FAIL", cashRejected: "CASH", mixedSplit: "SPLIT" };

describe("localizeCheckoutError", () => {
  it("shows a clear text when the device refuses a cash amount", () => {
    expect(localizeCheckoutError("Error: ՀԴՄ response code 188 tried: v0[cash=200 card=0 ext=false]", copy)).toBe("FAIL CASH");
    expect(localizeCheckoutError("ՀԴՄ response code 188 tried: v0[cash=100 card=100 ext=false]", copy)).toBe("FAIL CASH");
  });
  it("explains a mixed payment without a cash part", () => {
    expect(localizeCheckoutError("Error invoking remote method 'checkout:sale': Error: MIXED_SPLIT", copy)).toBe("SPLIT");
  });
  it("asks to open the shift instead of showing a technical code", () => {
    expect(localizeCheckoutError("Error invoking remote method 'checkout:sale': Error: SHIFT_CLOSED", copy)).toBe("SHIFT");
  });
  it("keeps details for card-only 188 and other codes", () => {
    expect(localizeCheckoutError("ՀԴՄ response code 188 tried: v0[cash=0 card=200 ext=false]", copy)).toContain("188 tried");
    expect(localizeCheckoutError("ՀԴՄ response code 152 v0[cash=200 card=0]", copy)).toContain("152");
  });
});
