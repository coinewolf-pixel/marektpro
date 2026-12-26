import { describe, expect, it } from "vitest";
import { shouldStealFocusToBarcode, shouldYieldKeyboard } from "../shared/focus-guard";

describe("POS focus guard", () => {
  it("yields when a PIN, tender, or settings field is focused", () => {
    expect(
      shouldYieldKeyboard({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "INPUT", id: "pin-input" },
      })
    ).toBe(true);
    expect(
      shouldYieldKeyboard({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "INPUT", id: "tendered-input" },
      })
    ).toBe(true);
    expect(
      shouldStealFocusToBarcode({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "INPUT", id: "" },
      })
    ).toBe(false);
  });

  it("yields on login, PIN gate, modal, and non-POS tabs", () => {
    expect(shouldYieldKeyboard({ gate: "activate", tab: "pos" })).toBe(true);
    expect(shouldYieldKeyboard({ gate: "pin", tab: "pos" })).toBe(true);
    expect(shouldYieldKeyboard({ gate: "pos", tab: "hardware" })).toBe(true);
    expect(shouldYieldKeyboard({ gate: "pos", tab: "pos", modalOpen: true })).toBe(true);
    expect(
      shouldYieldKeyboard({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "DIV", closest: () => ({}) },
      })
    ).toBe(true);
  });

  it("allows scanner capture only on the live POS barcode field", () => {
    expect(
      shouldYieldKeyboard({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "INPUT", id: "barcode-input" },
      })
    ).toBe(false);
    expect(
      shouldStealFocusToBarcode({
        gate: "pos",
        tab: "pos",
        activeElement: { tagName: "BUTTON", id: "" },
      })
    ).toBe(true);
  });
});
