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

  describe("на медленном телефоне", () => {
    const MARK = "0104850001000013215AbC12\u001d93dGVz";
    let now = 1_000_000;

    /** Сканер нажимает клавиши раз в `every` мс, а телефон разбирает каждую через `work` мс. */
    function scan(text: string, every: number, work: number, field = { id: "barcode-input", tagName: "INPUT", value: "" }): string[] {
      const codes: string[] = [];
      const scanner = new HidKeyboardWedgeScanner();
      scanner.setGuard(() => ({ gate: "pos", tab: "pos", activeElement: null }));
      scanner.start((code) => codes.push(code));
      let pressedAt = 5_000;
      for (const char of [...text, "Enter"]) {
        now += work;
        pressedAt += every;
        const gs = char === "\u001d";
        const upper = /[A-Z]/.test(char) && char !== "Enter";
        const event = {
          key: gs ? "]" : char,
          code: gs ? "BracketRight" : /\d/.test(char) ? `Digit${char}` : char === "Enter" ? "Enter" : `Key${char.toUpperCase()}`,
          ctrlKey: gs,
          shiftKey: upper,
          timeStamp: pressedAt,
          target: field,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        };
        listeners.get("keydown")?.(event);
        if (char === "Enter" && !event.stopPropagation.mock.calls.length) codes.push(`поле: ${field.value}`);
        if (char.length === 1 && !gs) field.value += char;
      }
      return codes;
    }

    beforeEach(() => vi.spyOn(Date, "now").mockImplementation(() => now));
    afterEach(() => vi.restoreAllMocks());

    it("код читается целиком, даже если каждое нажатие разбирается дольше паузы", () => {
      expect(scan("4850001000013", 5, 180)).toEqual(["4850001000013"]);
      expect(scan(MARK, 5, 180)).toEqual([MARK]);
    });

    it("беспроводной сканер с большими паузами не отдаёт обрывок кода", () => {
      // паузы больше порога сканера: код целиком читается из поля поиска
      expect(scan("4850001000013", 70, 0)).toEqual(["поле: 4850001000013"]);
      // разделителя GS в поле нет, поэтому код маркировки обязан собраться из нажатий
      expect(scan(MARK, 120, 0)).toEqual([MARK]);
    });

    it("первая цифра пришла позже остальных: код собирается по времени нажатий", () => {
      const field = { id: "barcode-input", tagName: "INPUT", value: "" };
      const codes: string[] = [];
      const scanner = new HidKeyboardWedgeScanner();
      scanner.setGuard(() => ({ gate: "pos", tab: "pos", activeElement: null }));
      scanner.start((code) => codes.push(code));
      const press = (keys: Array<[string, number]>) => {
        for (const [char, at] of keys) {
          listeners.get("keydown")?.({ key: char, code: char === "Enter" ? "Enter" : `Digit${char}`, timeStamp: at, target: field, preventDefault: vi.fn(), stopPropagation: vi.fn() });
          if (char !== "Enter") field.value += char;
        }
        field.value = "";
      };
      // журнал настоящего Android: сканер послал 4850001000037
      press([["8", 33678], ["5", 33682], ["0", 33694], ["0", 33695], ["0", 33697], ["1", 33702], ["4", 33672], ["0", 33707], ["0", 33713], ["0", 33717], ["0", 33724], ["3", 33730], ["7", 33733], ["Enter", 33737]]);
      // следующий код с теми же часами читается как обычно, одинаковое время порядок не меняет
      press([..."4850001000013", "Enter"].map((char, i) => [char, 34083 + Math.floor(i / 2) * 5]));
      expect(codes).toEqual(["4850001000037", "4850001000013"]);
      // часы события пошли заново: прошлое нажатие новому коду не мешает
      press([["9", 90_000], ...[..."4850001000013", "Enter"].map((char, i): [string, number] => [char, 500 + i])]);
      expect(codes.at(-1)).toBe("4850001000013");
    });

    it("одна длинная пауза посреди штрихкода не превращает его в другой код", () => {
      const field = { id: "barcode-input", tagName: "INPUT", value: "" };
      const codes: string[] = [];
      const scanner = new HidKeyboardWedgeScanner();
      scanner.setGuard(() => ({ gate: "pos", tab: "pos", activeElement: null }));
      scanner.start((code) => codes.push(code));
      let at = 5_000;
      const key = (char: string, pause: number) => {
        at += pause;
        const event = { key: char, code: char === "Enter" ? "Enter" : `Digit${char}`, timeStamp: at, target: field, preventDefault: vi.fn(), stopPropagation: vi.fn() };
        listeners.get("keydown")?.(event);
        if (char !== "Enter") field.value += char;
        return event;
      };
      [..."4850001000013"].forEach((char, i) => key(char, i === 5 ? 90 : 5));
      expect(key("Enter", 5).stopPropagation).not.toHaveBeenCalled();
      expect(codes).toEqual([]);
      // кассир набрал цифры сам и сразу отсканировал: в чек идёт штрихкод, а не всё подряд
      field.value = "123";
      at += 2_000;
      [..."4850001000013"].forEach((char) => key(char, 5));
      expect(key("Enter", 5).stopPropagation).toHaveBeenCalled();
      expect(codes).toEqual(["4850001000013"]);
    });
  });
});
