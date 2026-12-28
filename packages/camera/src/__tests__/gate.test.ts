import { describe, expect, it } from "vitest";
import { ScanGate, visiblePart } from "../gate";

describe("ScanGate", () => {
  it("accepts a code only after it is read twice in a row", () => {
    const gate = new ScanGate();
    expect(gate.see("111", 0)).toBe(false);
    expect(gate.see("222", 100)).toBe(false); // случайное чтение между кадрами
    expect(gate.see("111", 200)).toBe(false);
    expect(gate.see("111", 300)).toBe(true);
  });
  it("counts the same goods again only after they leave the camera", () => {
    const gate = new ScanGate();
    gate.see("111", 0);
    expect(gate.see("111", 100)).toBe(true);
    for (let t = 200; t <= 5000; t += 100) expect(gate.see("111", t)).toBe(false);
    expect(gate.see("111", 6000)).toBe(false);
    expect(gate.see("111", 6100)).toBe(true);
  });
  it("switches to the next goods at once", () => {
    const gate = new ScanGate();
    gate.see("111", 0);
    gate.see("111", 100);
    expect(gate.see("222", 200)).toBe(false);
    expect(gate.see("222", 300)).toBe(true);
  });
});

it("visiblePart follows object-fit: cover", () => {
  expect(visiblePart({ width: 1280, height: 720 }, { width: 640, height: 180 })).toEqual({ x: 0, y: 180, width: 1280, height: 360 });
  expect(visiblePart({ width: 720, height: 1280 }, { width: 360, height: 180 })).toEqual({ x: 0, y: 460, width: 720, height: 360 });
  expect(visiblePart({ width: 1280, height: 720 }, { width: 0, height: 0 })).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
});
