import { describe, expect, it } from "vitest";
import { ScanGate, centerPart } from "../gate";
import { pickCode, sameGoods } from "../pick";

const MARK = "0104810263033525212PoVLi6r\u001d93rXpA";
const EAN = "4810263033525";

describe("что камера отдаёт кассе", () => {
  it("код маркировки важнее штрихкода, а реклама и ссылки пропускаются", () => {
    const ean = { text: EAN, square: false };
    const promo = { text: "https://example.am/promo", square: true };
    expect(pickCode([promo, ean, { text: `\u001d${MARK}`, square: true }])).toBe(MARK);
    expect(pickCode([promo, ean])).toBe(EAN);
    expect(pickCode([promo])).toBeNull();
    expect(pickCode([])).toBeNull();
  });

  it("квадратный код без номера пачки отдаёт сам штрихкод товара", () => {
    const code = (text: string) => pickCode([{ text, square: true }]);
    expect(code(`01${"0" + EAN}17280131`)).toBe(EAN);
    expect(code(`]d201${"0" + EAN}10LOT7`)).toBe(EAN);
    expect(code(`https://id.gs1.org/01/0${EAN}?17=280131`)).toBe(EAN);
    expect(code("https://example.am/01/04810263033526")).toBeNull();
    expect(code("12345678901234567890")).toBeNull();
  });

  it("одна пачка перед камерой считается один раз, хотя на ней два кода", () => {
    const gate = new ScanGate();
    expect(gate.see(MARK, 0)).toBe(true);
    for (let t = 100; t < 2_000; t += 100) expect(gate.see(EAN, t)).toBe(false);
    // убрали и поднесли другую пачку без кода маркировки
    expect(gate.see(EAN, 4_000)).toBe(false);
    expect(gate.see(EAN, 4_100)).toBe(true);
  });

  it("сначала прочитался штрихкод, потом код маркировки: касса получает оба и сложит их в одну единицу", () => {
    const gate = new ScanGate();
    gate.see(EAN, 0);
    expect(gate.see(EAN, 100)).toBe(true);
    expect(gate.see(MARK, 200)).toBe(true);
    expect(gate.see(MARK, 300)).toBe(false);
    // точки читаются не в каждом кадре: пачка та же, пока её не убрали надолго
    expect(gate.see(MARK, 2_500)).toBe(false);
    expect(gate.see(MARK, 9_000)).toBe(true);
    expect(sameGoods(MARK, "04810263033525")).toBe(true);
    expect(sameGoods(MARK, "4810263033526")).toBe(false);
  });
});

it("крупный план берёт середину кадра без уменьшения", () => {
  expect(centerPart({ x: 0, y: 200, width: 1920, height: 700 }, 900)).toEqual({ x: 510, y: 200, width: 900, height: 700 });
});
