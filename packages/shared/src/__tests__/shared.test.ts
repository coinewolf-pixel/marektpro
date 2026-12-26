import { describe, expect, it } from "vitest";
import {
  computeEan13CheckDigit,
  parseWeightBarcode,
  matchProductByBarcode,
  hasPermission,
  assertPermission,
  createOutboxEvent,
  I18N,
  t,
} from "../index.js";

describe("EAN-13 Weight Barcode & Multi-Barcode Matching", () => {
  it("parses valid prefix 20–29 weight barcodes into PLU and kg", () => {
    const body = "220014501250"; // prefix 22, PLU 00145, weight 1250 g (1.25 kg)
    const barcode = body + computeEan13CheckDigit(body);
    const parsed = parseWeightBarcode(barcode);
    expect(parsed).not.toBeNull();
    expect(parsed?.prefix).toBe("22");
    expect(parsed?.pluCode).toBe("00145");
    expect(parsed?.weightGrams).toBe(1250);
    expect(parsed?.weightKg).toBe(1.25);
  });

  it("rejects invalid check digit or non-weight prefix", () => {
    const body = "220014501250";
    const badCheck = String((Number(computeEan13CheckDigit(body)) + 1) % 10);
    expect(parseWeightBarcode(body + badCheck)).toBeNull();

    const regularBody = "485000100123";
    expect(parseWeightBarcode(regularBody + computeEan13CheckDigit(regularBody))).toBeNull();
  });

  it("matches multiple barcodes per product and weight PLUs", () => {
    const catalog = [
      { id: "p1", barcodes: ["4850001001237", "4850001009998"], weightPlu: null },
      { id: "p2", barcodes: [], weightPlu: "145" },
    ];

    const exact = matchProductByBarcode("4850001009998", catalog);
    expect(exact).toEqual({ product: catalog[0], qty: 1, isWeight: false });

    const weightBody = "280014500500"; // 0.5 kg of PLU 145
    const weightMatch = matchProductByBarcode(weightBody + computeEan13CheckDigit(weightBody), catalog);
    expect(weightMatch).toEqual({ product: catalog[1], qty: 0.5, isWeight: true });
  });
});

describe("RBAC Permissions", () => {
  it("restricts cashier to POS sales and returns (no stock, no cost_view, no shift_admin)", () => {
    expect(hasPermission("cashier", "pos")).toBe(true);
    expect(hasPermission("cashier", "pos_return")).toBe(true);
    expect(hasPermission("cashier", "stock")).toBe(false);
    expect(hasPermission("cashier", "cost_view")).toBe(false);
    expect(hasPermission("cashier", "shift_admin")).toBe(false);
    expect(() => assertPermission("cashier", "stock")).toThrow();
  });

  it("grants manager stock/returns/shift_admin without cost_view, and owner everything", () => {
    expect(hasPermission("manager", "stock")).toBe(true);
    expect(hasPermission("manager", "pos_return")).toBe(true);
    expect(hasPermission("manager", "shift_admin")).toBe(true);
    expect(hasPermission("manager", "cost_view")).toBe(false);
    expect(hasPermission("owner", "cost_view")).toBe(true);
    expect(hasPermission("warehouse", "stock")).toBe(true);
    expect(hasPermission("warehouse", "pos")).toBe(false);
    expect(hasPermission("warehouse", "billing")).toBe(false);
    expect(hasPermission("manager", "staff")).toBe(true);
    expect(hasPermission("manager", "billing")).toBe(false);
  });
});

describe("Offline Outbox Events", () => {
  it("creates pending outbox events with unique UUID idempotency keys", () => {
    const e1 = createOutboxEvent({
      storeId: "store-1",
      terminalId: "till-1",
      eventType: "SALE_COMPLETED",
      payload: { totalAmd: 4500 },
    });
    const e2 = createOutboxEvent({
      storeId: "store-1",
      terminalId: "till-1",
      eventType: "SALE_COMPLETED",
      payload: { totalAmd: 4500 },
    });
    expect(e1.status).toBe("pending");
    expect(e1.attempts).toBe(0);
    expect(e1.idempotencyKey).not.toBe(e2.idempotencyKey);
    expect(e1.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

describe("HY / RU i18n Parity", () => {
  it("has identical non-empty keys in both Armenian (hy) and Russian (ru)", () => {
    const hyKeys = Object.keys(I18N.hy).sort();
    const ruKeys = Object.keys(I18N.ru).sort();
    expect(hyKeys).toEqual(ruKeys);
    for (const key of hyKeys as Array<keyof typeof I18N.hy>) {
      expect(t("hy", key).trim().length).toBeGreaterThan(0);
      expect(t("ru", key).trim().length).toBeGreaterThan(0);
    }
  });
});

import { generateInternalBarcode, isCrowdCatalogBarcode as crowdEligible, isInternalBarcode, parseWeightBarcode as parseWeight, verifyEan13CheckDigit as verifyEan } from "../barcode";

describe("internal store barcodes for goods without their own barcode", () => {
  it("generates valid EAN-13 codes with the reserved in-store prefix", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateInternalBarcode();
      expect(code).toMatch(/^04\d{11}$/);
      expect(verifyEan(code)).toBe(true);
      expect(isInternalBarcode(code)).toBe(true);
      expect(parseWeight(code)).toBeNull();
    }
  });

  it("is deterministic for given digits and never looks like a real manufacturer code", () => {
    expect(generateInternalBarcode("1234567890")).toBe(generateInternalBarcode("1234567890"));
    expect(isInternalBarcode("4850001000013")).toBe(false);
  });

  it("internal codes are not contributed to the shared catalog", () => {
    expect(crowdEligible(generateInternalBarcode())).toBe(false);
    expect(crowdEligible("4850001000013")).toBe(true);
  });
});
