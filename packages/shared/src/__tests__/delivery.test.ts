import { describe, expect, it } from "vitest";
import { cleanDelivery, deliveryTotal, parsePrice, sameDelivery } from "../delivery";

describe("supplier invoice", () => {
  it("keeps the header tidy and drops nonsense dates", () => {
    expect(cleanDelivery({ supplier: "  «Կաթ»   ՍՊԸ ", number: " Ա-15 ", date: "2026-12-28" })).toEqual({ supplier: "«Կաթ» ՍՊԸ", number: "Ա-15", date: "2026-12-28" });
    expect(cleanDelivery({ supplier: 5, date: "28.12.2026" })).toEqual({ supplier: "", number: "", date: null });
    expect(cleanDelivery({ date: "2026-19-45" }).date).toBeNull();
    expect(cleanDelivery(undefined)).toEqual({ supplier: "", number: "", date: null });
  });
  it("counts the total to the hundredth like the paper", () => {
    expect(deliveryTotal([{ qty: 3, costPriceAmd: 383.33 }, { qty: 1.25, costPriceAmd: 1000 }, { qty: 7 }])).toBe(2399.99);
  });
  it("reads prices the way people type them", () => {
    expect(parsePrice("383,335")).toBe(383.34);
    expect(parsePrice("1 200")).toBe(1200);
    expect(parsePrice("0")).toBe(0);
    expect(parsePrice("-5")).toBeNull();
    expect(parsePrice("abc")).toBeNull();
  });
  it("recognises the same invoice entered twice", () => {
    const known = [{ supplier: "«Կաթ» ՍՊԸ", number: "Ա-15" }];
    expect(sameDelivery(known, { supplier: "Կաթ ՍՊԸ", number: "ա15", date: null })).toBe(known[0]);
    expect(sameDelivery(known, { supplier: "Հաց ՍՊԸ", number: "Ա-15", date: null })).toBeUndefined();
    expect(sameDelivery([{ supplier: "Կաթ", number: "" }], { supplier: "Կաթ", number: "", date: null })).toBeUndefined();
  });
});
