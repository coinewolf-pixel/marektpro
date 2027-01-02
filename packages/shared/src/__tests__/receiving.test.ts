import { describe, expect, it, vi } from "vitest";
import { attachScanner, computeEan13CheckDigit, parseQty, receiveProduct, receiveScan, settleReceive, type ScanEvent } from "../index";

const milk = { id: "milk", barcodes: ["4850000000013"], weightPlu: null };
const cheese = { id: "cheese", barcodes: [], weightPlu: "123" };
const weighed = "210012301250";
const label = weighed + computeEan13CheckDigit(weighed); // PLU 00123, 1,250 кг

describe("receiving list", () => {
  it("counts repeated scans, adds the weight of a scale label and keeps the last scan on top", () => {
    let lines = receiveScan([], "4850000000013", [milk, cheese]);
    lines = receiveScan(lines, label, [milk, cheese]);
    lines = receiveScan(lines, "4850000000013", [milk, cheese]);
    expect(lines.map((l) => [l.productId, l.qty])).toEqual([["milk", 2], ["cheese", 1.25]]);
  });
  it("keeps an unknown code with its count until the card appears", () => {
    let lines = receiveScan(receiveScan([], "4850000000013", []), "4850000000013", []);
    lines = receiveScan(lines, label, []);
    expect(lines).toMatchObject([{ productId: null, code: "00123", isPlu: true, qty: 1.25 }, { productId: null, code: "4850000000013", qty: 2 }]);
    expect(settleReceive(lines, [milk, cheese]).map((l) => [l.productId, l.qty])).toEqual([["cheese", 1.25], ["milk", 2]]);
  });
  it("merges a resolved code into the product line and drops deleted products", () => {
    const lines = receiveProduct(receiveScan(receiveProduct([], "gone"), "4850000000013", []), "milk", 3);
    expect(settleReceive(lines, [milk]).map((l) => [l.productId, l.qty])).toEqual([["milk", 4]]);
  });
  it("reads a quantity typed right before a scan with another layout", () => {
    expect(parseQty("2,5")).toBe(2.5);
    expect(parseQty("12ձյօ")).toBe(12);
    expect(parseQty("0")).toBeNull();
    expect(parseQty("-3")).toBeNull();
    expect(parseQty("4850000000013")).toBeNull();
  });
});

describe("attachScanner", () => {
  it("catches a fast scan, swallows its Enter and stays silent when blocked", () => {
    let listener: ((e: ScanEvent) => void) | null = null;
    const target = { addEventListener: (_t: string, l: (e: ScanEvent) => void) => void (listener = l), removeEventListener: () => void (listener = null) };
    const codes: string[] = [];
    let blocked = false;
    let stopped = 0;
    const off = attachScanner(target, (code) => codes.push(code), () => blocked);
    const press = (key: string) =>
      listener?.({ key, code: /\d/.test(key) ? `Digit${key}` : key, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined, stopPropagation: () => void stopped++ });
    for (const key of [..."4850000000013", "Enter"]) press(key);
    blocked = true;
    for (const key of [..."4850000000013", "Enter"]) press(key);
    expect(codes).toEqual(["4850000000013"]);
    expect(stopped).toBe(1);
    off();
    expect(listener).toBeNull();
  });

  it("puts a late key back in its place, in a barcode and in a marking code", () => {
    let listener: ((e: ScanEvent) => void) | null = null;
    const codes: string[] = [];
    attachScanner({ addEventListener: (_t, l) => void (listener = l), removeEventListener: () => undefined }, (code) => codes.push(code), () => false);
    /** Клавиша `late` нажата вовремя, а пришла после шести следующих. */
    const scan = (text: string, late: number, start: number) => {
      const keys = [...text, "Enter"].map((char, i) => ({ char, at: start + i * 4 }));
      keys.splice(late + 6, 0, ...keys.splice(late, 1));
      for (const { char, at } of keys) {
        const gs = char === "\u001d";
        const code = gs ? "BracketRight" : /\d/.test(char) ? `Digit${char}` : char === "Enter" ? char : `Key${char.toUpperCase()}`;
        listener?.({ key: gs ? "]" : char, code, shiftKey: /^[A-Z]$/.test(char), ctrlKey: gs, altKey: false, metaKey: false, timeStamp: at, preventDefault: () => undefined, stopPropagation: () => undefined });
      }
    };
    const mark = "0104850001000013215AbC12\u001d93dGVz";
    scan("4850001000037", 0, 1_000);
    scan("4850001000037", 5, 3_000);
    scan(mark, 0, 5_000);
    scan(mark, 19, 7_000);
    expect(codes).toEqual(["4850001000037", "4850001000037", mark, mark]);
  });

  it("reads the whole code on a phone that handles every key slower than the scanner types", () => {
    vi.useFakeTimers();
    let listener: ((e: ScanEvent) => void) | null = null;
    const codes: string[] = [];
    attachScanner({ addEventListener: (_t, l) => void (listener = l), removeEventListener: () => undefined }, (code) => codes.push(code), () => false);
    [..."4850001000013", "Enter"].forEach((key, i) => {
      vi.advanceTimersByTime(180);
      listener!({ key, code: /\d/.test(key) ? `Digit${key}` : key, timeStamp: 5_000 + i * 5, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined, stopPropagation: () => undefined });
    });
    vi.useRealTimers();
    expect(codes).toEqual(["4850001000013"]);
  });

  it("takes the code out of the field and keeps what was typed before it", () => {
    vi.useFakeTimers();
    let listener: ((e: ScanEvent) => void) | null = null;
    const field = { value: "" };
    const codes: string[] = [];
    attachScanner({ addEventListener: (_t, l) => void (listener = l), removeEventListener: () => undefined }, (code) => codes.push(code), () => false);
    const type = (text: string, pauseMs: number) => {
      for (const key of text) {
        vi.advanceTimersByTime(pauseMs);
        listener?.({ key, code: `Digit${key}`, target: field, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined, stopPropagation: () => undefined });
        field.value += key;
      }
    };
    type("2000", 120);
    vi.advanceTimersByTime(300);
    type("4850000000013", 6);
    expect(field.value).toBe("20004850000000013");
    listener!({ key: "Enter", code: "Enter", target: field, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => undefined, stopPropagation: () => undefined });
    vi.useRealTimers();
    expect(field.value).toBe("2000");
    expect(codes).toEqual(["4850000000013"]);
  });
});
