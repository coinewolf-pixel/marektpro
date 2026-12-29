import { describe, expect, it } from "vitest";
import {
  EmarkKeys,
  ScanBuffer,
  emarkBarcode,
  emarkTail,
  matchProductByBarcode,
  missingMarks,
  needsEmark,
  parseEmark,
  physicalChar,
  placeMark,
  plainBarcode,
  receiveScan,
  trimMarks,
  type ScanKey,
} from "../index";

const GS = "\u001d";
/** Пример с e-mark.am/hy/sales и пример пачки сигарет из руководства ПЕК. */
const COMMON = `0104810263033525212PoVLi6r${GS}93rXpA`;
const PACK = "04859996301235j8FdgGkUmp3Z2N2";

const SHIFTED = ')!@#$%^&*(_+{}|:"~<>?';
const PLAIN = "0123456789-=[]\\;'`,./";
const CODES = [...Array.from({ length: 10 }, (_, i) => `Digit${i}`), "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash"];

/** Как этот знак нажимает сканер на американской раскладке; `key` портит раскладка кассира. */
function press(char: string, layout: (char: string) => string = (c) => c): ScanKey {
  if (/[a-z]/i.test(char)) return { key: layout(char), code: `Key${char.toUpperCase()}`, shiftKey: char !== char.toLowerCase() };
  const at = PLAIN.indexOf(char);
  return at >= 0 ? { key: layout(char), code: CODES[at], shiftKey: false } : { key: layout(char), code: CODES[SHIFTED.indexOf(char)], shiftKey: true };
}

describe("код маркировки E-Mark", () => {
  it("общий код и пачка сигарет", () => {
    expect(parseEmark(COMMON)).toEqual({ code: COMMON, gtin: "04810263033525" });
    expect(parseEmark(PACK)).toEqual({ code: PACK, gtin: "04859996301235" });
  });

  it("как бы сканер ни записал разделитель и начало, на ՀԴՄ уходит один и тот же код", () => {
    const [head, tail] = COMMON.split(GS) as [string, string];
    for (const raw of [`${GS}${COMMON}`, `]d2${COMMON}`, `]d2${GS}${COMMON}\r\n`, `${head}\\u001d${tail}`, `${head}<GS>${tail}`, "(01)04810263033525(21)2PoVLi6r(93)rXpA"]) {
      expect(parseEmark(raw)?.code, raw).toBe(COMMON);
    }
    // сканер разделитель не передаёт: код уходит как есть (e-mark.am/hy/sales)
    expect(parseEmark(head + tail)?.code).toBe(head + tail);
  });

  it("обычный штрихкод, ссылка и испорченный код маркировкой не считаются", () => {
    for (const raw of ["4850001001065", "https://example.am/promo/0104810263033525", COMMON.replace("33525", "33524"), "04859996301235 8FdgGkUmp3Z2N2", "0104810263033525", ""]) expect(parseEmark(raw), raw).toBeNull();
  });

  it("находит товар по обычному штрихкоду с той же упаковки, в том числе по короткому", () => {
    const goods = [
      { id: "water", barcodes: ["4810263033525"] },
      { id: "cigarettes", barcodes: ["48506373"] },
      { id: "usa", barcodes: ["097421441000"] },
    ];
    expect(matchProductByBarcode(COMMON, goods)).toEqual({ product: goods[0], qty: 1, isWeight: false, mark: COMMON });
    expect(matchProductByBarcode("00000048506373j8FdgGkUmp3Z2N2", goods)).toMatchObject({ product: { id: "cigarettes" }, mark: "00000048506373j8FdgGkUmp3Z2N2" });
    expect(matchProductByBarcode(PACK, goods)).toBeNull();
    expect(matchProductByBarcode("4810263033525", goods)?.mark).toBeUndefined();
    expect(emarkBarcode("00000048506373")).toBe("48506373");
    expect(emarkBarcode("00097421441000")).toBe("097421441000");
    expect(plainBarcode(PACK)).toBe("4859996301235");
    expect(plainBarcode(" 4810263033525 ")).toBe("4810263033525");
  });

  it("в приёмке код маркировки считается товаром, а не незнакомым кодом", () => {
    expect(receiveScan([], COMMON, [{ id: "water", barcodes: ["4810263033525"] }])).toMatchObject([{ productId: "water", qty: 1 }]);
    expect(receiveScan([], PACK, [])).toMatchObject([{ productId: null, code: "4859996301235", qty: 1 }]);
  });
});

describe("сканер печатает код маркировки как клавиатура", () => {
  const armenian = (c: string) => String.fromCharCode(0x561 + (c.charCodeAt(0) % 38));
  const caps = (c: string) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase());

  function type(code: string, layout?: (c: string) => string, gs: ScanKey[] = [{ key: "Control", code: "ControlLeft", ctrlKey: true }, { key: "]", code: "BracketRight", ctrlKey: true }]): string | null {
    const buffer = new ScanBuffer(50, 8);
    let at = 1_000;
    let result: string | null = null;
    for (const char of code) for (const key of char === GS ? gs : [press(char, layout)]) buffer.feed(key, (at += 5));
    result = buffer.feed({ key: "Enter", code: "Enter" }, at + 5);
    return result;
  }

  it("при любой раскладке и с Caps Lock регистр и знаки не меняются", () => {
    const code = `010485000178181321aB!"%&*/+=;:<>?_-'${GS}91EE10${GS}92abc=`;
    expect(parseEmark(code)?.code).toBe(code);
    expect(type(code)).toBe(code);
    expect(type(code, armenian)).toBe(code);
    expect(type(code, caps)).toBe(code);
    expect(type(PACK, armenian)).toBe(PACK);
  });

  it("разделитель понимается как Ctrl+], F8, Alt+029 и как сам знак", () => {
    const alt: ScanKey[] = [{ key: "Alt", code: "AltLeft", altKey: true }, ...["0", "2", "9"].map((d) => ({ key: d, code: `Numpad${d}`, altKey: true }))];
    expect(type(COMMON, undefined, [{ key: "F8", code: "F8" }])).toBe(COMMON);
    expect(type(COMMON, undefined, alt)).toBe(COMMON);
    expect(type(COMMON, undefined, [{ key: GS, code: "" }])).toBe(COMMON);
  });

  it("обычный штрихкод и набранный текст читаются как раньше", () => {
    expect(type("4850001001065", armenian)).toBe("4850001001065");
    expect(type("coca cola".replace(" ", ""))).toBeNull();
    const keys = new EmarkKeys();
    expect(keys.feed({ key: "F8", code: "F8" })).toBe(false);
    expect(physicalChar("Quote", true)).toBe('"');
    expect(physicalChar("ShiftLeft")).toBeNull();
  });
});

describe("коды в чеке", () => {
  const line = (qty: number, marks?: string[]) => ({ productId: "a", qty, marks });

  it("код после обычного штрихкода не добавляет вторую пачку", () => {
    expect(placeMark([line(1)], "a", COMMON)).toEqual({ index: 0, grow: false });
    expect(placeMark([line(1, [PACK])], "a", COMMON)).toEqual({ index: 0, grow: true });
    expect(placeMark([line(1, [COMMON])], "a", COMMON)).toBe("duplicate");
    expect(placeMark([line(1)], "b", COMMON)).toBe("new");
  });

  it("сколько кодов не хватает и что остаётся при уменьшении количества", () => {
    expect(missingMarks(line(3, [COMMON]))).toBe(2);
    expect(missingMarks(line(1, [COMMON]))).toBe(0);
    expect(trimMarks([COMMON, PACK], 1)).toEqual([COMMON]);
    expect(trimMarks([COMMON], 0)).toBeUndefined();
    expect(needsEmark({ adgCode: "2402" })).toBe(true);
    expect(needsEmark({ adgCode: "2202" })).toBe(false);
    expect(needsEmark({ adgCode: "2202", marked: true })).toBe(true);
    expect(emarkTail(COMMON)).toBe("oVLi6r");
    expect(emarkTail(PACK)).toBe("8FdgGk");
  });
});
