import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HidKeyboardWedgeScanner } from "../devices/scanner";

type Listener = (event: Record<string, unknown>) => void;

describe("Enter sent by the scanner", () => {
  const listeners = new Map<string, Listener>();
  beforeEach(() => {
    vi.stubGlobal("window", {
      addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
      setTimeout,
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    listeners.clear();
  });

  function press(key: string) {
    const event = { key, code: /\d/.test(key) ? `Digit${key}` : key, shiftKey: false, target: null, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    listeners.get("keydown")?.(event);
    return event;
  }

  it("never reaches the till, where Enter prints a fiscal receipt", () => {
    const codes: string[] = [];
    const scanner = new HidKeyboardWedgeScanner();
    scanner.setGuard(() => ({ gate: "pos", tab: "pos", activeElement: null }));
    scanner.setFocusTarget(() => ({ focus: () => undefined }) as unknown as HTMLElement);
    scanner.start((code) => codes.push(code));
    for (const digit of "4850000000014") press(digit);
    expect(press("Enter").stopPropagation).toHaveBeenCalled();
    expect(codes).toEqual(["4850000000014"]);
    // Enter кассира без скана проходит дальше и оплачивает
    expect(press("Enter").stopPropagation).not.toHaveBeenCalled();
  });
});
