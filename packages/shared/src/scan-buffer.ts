import { GS, parseEmark } from "./emark.js";

/**
 * Сканер штрихкода работает как клавиатура, поэтому при армянской раскладке вместо цифр
 * приходят буквы («ձ», «յ», «օ»…). Физическая клавиша при этом та же, и код восстанавливается по ней.
 */
export function physicalDigit(code: string | undefined, shift = false): string | null {
  if (shift || !code) return null;
  return /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1] ?? null;
}

const SHIFT_DIGITS = ")!@#$%^&*(";
const SIGN_KEYS: Record<string, string> = {
  Minus: "-_",
  Equal: "=+",
  BracketLeft: "[{",
  BracketRight: "]}",
  Backslash: "\\|",
  Semicolon: ";:",
  Quote: "'\"",
  Backquote: "`~",
  Comma: ",<",
  Period: ".>",
  Slash: "/?",
  NumpadDecimal: "..",
  NumpadDivide: "//",
  NumpadMultiply: "**",
  NumpadSubtract: "--",
  NumpadAdd: "++",
};

/** Знак американской раскладки: сканер нажимает клавиши по ней, какую бы раскладку ни выбрал кассир. Caps Lock тоже не мешает. */
export function physicalChar(code: string | undefined, shift = false): string | null {
  if (!code) return null;
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return shift ? letter : letter.toLowerCase();
  const digit = /^Digit(\d)$/.exec(code)?.[1];
  if (digit) return shift ? SHIFT_DIGITS[Number(digit)]! : digit;
  const pad = /^Numpad(\d)$/.exec(code)?.[1];
  return pad ?? SIGN_KEYS[code]?.[shift ? 1 : 0] ?? null;
}

export interface ScanKey {
  key: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

/**
 * Когда клавишу нажали. Слабый телефон разбирает быстрый код дольше, чем сканер его печатает, и по часам
 * в момент разбора между знаками видны паузы, которых не было: код терял начало, а QR разделитель.
 */
export function pressedAt(event: { timeStamp?: number }): number {
  return event.timeStamp || Date.now();
}

/**
 * Знаки кода по времени нажатия. Занятый телефон отдаёт первую цифру позже следующих: в порядке прихода
 * из 4850001… выходило 8500014…, и скан пропадал. Сканер жмёт по порядку, поэтому верим времени.
 */
export class TimedText {
  private chars: Array<{ at: number; char: string }> = [];

  get length(): number {
    return this.chars.length;
  }

  add(char: string, at = this.chars.at(-1)?.at ?? 0): void {
    let place = this.chars.length;
    while (place > 0 && this.chars[place - 1]!.at > at) place -= 1;
    this.chars.splice(place, 0, { at, char });
  }

  clear(): void {
    this.chars = [];
  }

  toString(): string {
    return this.chars.map(({ char }) => char).join("");
  }
}

/** Это нажатие не продолжает начатый код: прошло больше `pauseMs`, или часы события другие. */
export const isNewScan = (nowMs: number, lastAt: number, pauseMs: number): boolean => Math.abs(nowMs - lastAt) > pauseMs;

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "CapsLock"]);

/**
 * Собирает код маркировки из нажатий сканера. В нём важны регистр и каждый знак, а разделитель GS (29)
 * сканеры передают по-разному: Ctrl+], F8 или Alt и цифрами 029.
 */
export class EmarkKeys {
  private readonly text = new TimedText();
  private alt = "";

  reset(): void {
    this.text.clear();
    this.alt = "";
  }

  private flushAlt(): void {
    const value = Number(this.alt);
    if (this.alt && value > 0 && value < 128) this.text.add(String.fromCharCode(value));
    this.alt = "";
  }

  /** true: нажатие принадлежит сканеру, программе его отдавать не нужно (Ctrl+], F8, Alt+цифры). */
  feed(event: ScanKey, at?: number): boolean {
    if (MODIFIERS.has(event.key)) {
      if (event.key === "Alt") this.flushAlt();
      return false;
    }
    const pad = event.altKey ? /^Numpad(\d)$/.exec(event.code ?? "")?.[1] : undefined;
    if (pad) {
      this.alt += pad;
      return true;
    }
    this.flushAlt();
    if (event.key === GS || event.key === "F8" || (event.ctrlKey && (event.code === "BracketRight" || event.key === "]"))) {
      // без начатого кода это обычное нажатие человека
      if (!this.text.length) return false;
      this.text.add(GS, at);
      return true;
    }
    if (event.key.length === 1 || event.key === "Dead") {
      const char = physicalChar(event.code, event.shiftKey) ?? (event.key.length === 1 ? event.key : "");
      if (char) this.text.add(char, at);
    }
    return false;
  }

  /** Enter: код маркировки, если это он. */
  take(): string | null {
    this.flushAlt();
    const mark = parseEmark(this.text.toString());
    this.reset();
    return mark?.code ?? null;
  }
}

/** Собирает код, пока сканер «печатает» в поле, и отдаёт его по Enter: цифрами или целиком, если это код маркировки. */
export class ScanBuffer {
  private readonly digits = new TimedText();
  private onlyDigits = true;
  private lastAt = 0;
  private readonly mark = new EmarkKeys();

  constructor(
    private readonly maxPauseMs = 300,
    private readonly minLength = 4
  ) {}

  reset(): void {
    this.digits.clear();
    this.onlyDigits = true;
    this.lastAt = 0;
    this.mark.reset();
  }

  /** Следующий символ начнёт новый код: после паузы или Enter. */
  startsAt(nowMs: number): boolean {
    return isNewScan(nowMs, this.lastAt, this.maxPauseMs);
  }

  /** Возвращает код после Enter, если всё введено цифровыми клавишами или это код маркировки; иначе null, и поле читается как текст. */
  feed(event: ScanKey, nowMs: number): string | null {
    if (this.startsAt(nowMs)) this.reset();
    this.lastAt = Math.max(this.lastAt, nowMs);
    if (event.key === "Enter") {
      const code = this.mark.take() ?? (this.onlyDigits && this.digits.length >= this.minLength ? this.digits.toString() : null);
      this.reset();
      return code;
    }
    this.mark.feed(event, nowMs);
    if (event.key.length !== 1 || event.ctrlKey || event.altKey) {
      if (!MODIFIERS.has(event.key)) this.onlyDigits = false;
      return null;
    }
    const digit = physicalDigit(event.code, event.shiftKey) ?? (/^\d$/.test(event.key) ? event.key : null);
    if (digit === null) this.onlyDigits = false;
    else this.digits.add(digit, nowMs);
    return null;
  }
}

/** Человек не набирает восемь цифр с такими паузами, а сканер набирает: так они отличаются в любом поле. */
const SCAN_PAUSE_MS = 50;
const SCAN_MIN_DIGITS = 8;

interface TextField {
  value: string;
}

export interface ScanEvent extends ScanKey {
  target?: unknown;
  timeStamp?: number;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Клавиши, которыми сканер передаёт разделитель GS: их нельзя принять за команду браузера или кассы. */
export function isScannerControl(event: ScanKey): boolean {
  return MODIFIERS.has(event.key) || (Boolean(event.ctrlKey) && event.code === "BracketRight") || (Boolean(event.altKey) && /^Numpad\d$/.test(event.code ?? ""));
}

type ScanListener = (event: ScanEvent) => void;

export interface ScanTarget {
  addEventListener(type: "keydown", listener: ScanListener, capture: boolean): void;
  removeEventListener(type: "keydown", listener: ScanListener, capture: boolean): void;
}

function textField(target: unknown): TextField | null {
  return target && typeof target === "object" && typeof (target as TextField).value === "string" ? (target as TextField) : null;
}

/** Возвращает полю прежний текст так, чтобы это заметил и React: через родной setter и событие input. */
function restoreText(field: TextField, text: string): void {
  if (field.value === text) return;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")?.set;
  if (setter) setter.call(field, text);
  else field.value = text;
  (field as unknown as { dispatchEvent?: (event: Event) => void }).dispatchEvent?.(new Event("input", { bubbles: true }));
}

/**
 * Слушает сканер на всём экране, даже когда курсор стоит в поле суммы, скидки или количества:
 * набранное до скана остаётся, а сам код из поля убирается.
 * Возвращает функцию, которая отключает прослушивание.
 */
export function attachScanner(target: ScanTarget, onScan: (code: string) => void, isBlocked: () => boolean): () => void {
  const buffer = new ScanBuffer(SCAN_PAUSE_MS, SCAN_MIN_DIGITS);
  let field: TextField | null = null;
  let textBefore = "";
  const onKey: ScanListener = (event) => {
    if (isBlocked() || event.metaKey || ((event.ctrlKey || event.altKey) && !isScannerControl(event))) return buffer.reset();
    const now = pressedAt(event);
    if (event.key.length === 1 && buffer.startsAt(now)) {
      field = textField(event.target);
      textBefore = field?.value ?? "";
    }
    const code = buffer.feed(event, now);
    if (!code) return;
    event.preventDefault();
    event.stopPropagation();
    if (field) restoreText(field, textBefore);
    onScan(code);
  };
  target.addEventListener("keydown", onKey, true);
  return () => target.removeEventListener("keydown", onKey, true);
}
