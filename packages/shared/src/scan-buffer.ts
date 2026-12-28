/**
 * Сканер штрихкода работает как клавиатура, поэтому при армянской раскладке вместо цифр
 * приходят буквы («ձ», «յ», «օ»…). Физическая клавиша при этом та же, и код восстанавливается по ней.
 */
export function physicalDigit(code: string | undefined, shift = false): string | null {
  if (shift || !code) return null;
  return /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1] ?? null;
}

export interface ScanKey {
  key: string;
  code?: string;
  shiftKey?: boolean;
}

/** Собирает код, пока сканер «печатает» в поле, и отдаёт его цифрами по Enter. */
export class ScanBuffer {
  private digits = "";
  private onlyDigits = true;
  private lastAt = 0;

  constructor(
    private readonly maxPauseMs = 300,
    private readonly minLength = 4
  ) {}

  reset(): void {
    this.digits = "";
    this.onlyDigits = true;
    this.lastAt = 0;
  }

  /** Следующий символ начнёт новый код: после паузы или Enter. */
  startsAt(nowMs: number): boolean {
    return nowMs - this.lastAt > this.maxPauseMs;
  }

  /** Возвращает код после Enter, если всё введено цифровыми клавишами; иначе null, и поле читается как текст. */
  feed(event: ScanKey, nowMs: number): string | null {
    if (this.startsAt(nowMs)) this.reset();
    this.lastAt = nowMs;
    if (event.key === "Enter") {
      const code = this.onlyDigits && this.digits.length >= this.minLength ? this.digits : null;
      this.reset();
      return code;
    }
    if (event.key.length !== 1) {
      if (event.key !== "Shift") this.onlyDigits = false;
      return null;
    }
    const digit = physicalDigit(event.code, event.shiftKey) ?? (/^\d$/.test(event.key) ? event.key : null);
    if (digit === null) this.onlyDigits = false;
    else this.digits += digit;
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
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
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
    if (event.ctrlKey || event.altKey || event.metaKey || isBlocked()) return buffer.reset();
    const now = Date.now();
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
