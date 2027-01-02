import { EmarkKeys, TimedText, attachScanner, isNewScan, isScannerControl, parseWeightBarcode, physicalDigit, pressedAt, verifyGtin, type ScanKey, type ScanTarget } from "@marketpro/shared";
import {
  BARCODE_INPUT_ID,
  isBarcodeInput,
  readDomFocus,
  shouldStealFocusToBarcode,
  shouldYieldKeyboard,
  type KeyboardYieldOptions,
} from "../shared/focus-guard";

/**
 * USB/HID Barcode Scanner (Keyboard-Wedge) Driver.
 *
 * Retail UX invariant: attaches a global keydown listener in the renderer with
 * inter-keystroke timing (< maxInterKeyMs). Focus recovery is allowed only on the
 * live POS screen when no other input, modal, login, or PIN field is active.
 */
export interface BarcodeScannerConfig {
  /** Maximum milliseconds between consecutive characters from a hardware scanner (default 50ms). */
  maxInterKeyMs: number;
  /** Minimum barcode length to accept (default 4). */
  minLength: number;
  /** Terminator key sent by USB HID scanners (default 'Enter'). */
  terminatorKey: "Enter" | "Tab";
}

export type BarcodeScanHandler = (barcode: string) => void;
export type ScannerGuardGetter = () => KeyboardYieldOptions;

export interface BarcodeScannerDriver {
  start(onScan: BarcodeScanHandler): void;
  stop(): void;
  ensureFocus(): void;
}

export const DEFAULT_SCANNER_CONFIG: BarcodeScannerConfig = {
  maxInterKeyMs: 50,
  minLength: 4,
  terminatorKey: "Enter",
};

/** Беспроводной сканер печатает с паузами. Код маркировки по ошибке не наберёшь, поэтому его ждём дольше штрихкода. */
const MARK_PAUSE_MS = 300;

const DIGITS = /^\d+$/;

/** Код собран не с начала, если в поле поиска его больше: тогда его целиком прочитает само поле. */
function isTail(buffer: string, typed: string): boolean {
  return typed.length > buffer.length && typed.endsWith(buffer) && (DIGITS.test(typed) || !DIGITS.test(buffer)) && (verifyGtin(typed) || !verifyGtin(buffer));
}

export class HidKeyboardWedgeScanner implements BarcodeScannerDriver {
  private readonly buffer = new TimedText();
  private readonly mark = new EmarkKeys();
  private lastKeyAt = 0;
  private handler: BarcodeScanHandler | null = null;
  private listening = false;
  private focusTarget: (() => HTMLElement | null) | null = null;
  private guardGetter: ScannerGuardGetter | null = null;

  constructor(private readonly config: BarcodeScannerConfig = DEFAULT_SCANNER_CONFIG) {}

  setFocusTarget(getter: () => HTMLElement | null): void {
    this.focusTarget = getter;
  }

  setGuard(getter: ScannerGuardGetter): void {
    this.guardGetter = getter;
  }

  start(onScan: BarcodeScanHandler): void {
    this.handler = onScan;
    if (typeof window !== "undefined" && !this.listening) {
      window.addEventListener("keydown", this.onWindowKey, true);
      window.addEventListener("focusin", this.onFocusIn, true);
      this.listening = true;
    }
  }

  stop(): void {
    this.handler = null;
    this.clear();
    if (typeof window !== "undefined" && this.listening) {
      window.removeEventListener("keydown", this.onWindowKey, true);
      window.removeEventListener("focusin", this.onFocusIn, true);
      this.listening = false;
    }
  }

  private currentGuard(eventTarget?: EventTarget | null): KeyboardYieldOptions {
    const base = this.guardGetter?.() ?? {};
    return {
      ...base,
      activeElement: base.activeElement ?? readDomFocus(),
      eventTarget: (eventTarget as KeyboardYieldOptions["eventTarget"]) ?? base.eventTarget ?? null,
      barcodeInputId: base.barcodeInputId ?? BARCODE_INPUT_ID,
    };
  }

  ensureFocus(): void {
    if (!shouldStealFocusToBarcode(this.currentGuard())) return;
    const el = this.focusTarget?.() ?? (typeof document !== "undefined" ? document.getElementById(BARCODE_INPUT_ID) : null);
    if (el && typeof (el as HTMLElement).focus === "function") {
      (el as HTMLElement).focus();
    }
  }

  /** true: это был конец скана, код отдан обработчику. `code` и `shift` нужны при армянской раскладке: сканер жмёт те же клавиши, а Windows выдаёт буквы. `typed` это текст в поле поиска. */
  handleKey(key: string, nowMs: number, code?: string, shift = false, typed = ""): boolean {
    if (!this.handler) return false;
    if (isNewScan(nowMs, this.lastKeyAt, MARK_PAUSE_MS)) {
      this.clear();
      this.lastKeyAt = nowMs;
    } else if (nowMs - this.lastKeyAt > this.config.maxInterKeyMs) this.buffer.clear();
    this.lastKeyAt = Math.max(this.lastKeyAt, nowMs);

    if (key === this.config.terminatorKey) {
      const scanned = this.mark.take() ?? this.buffer.toString().trim();
      this.clear();
      if (scanned.length < this.config.minLength || isTail(scanned, typed)) return false;
      this.handler(scanned);
      return true;
    }

    this.mark.feed({ key, code, shiftKey: shift }, nowMs);
    if (key.length === 1) {
      this.buffer.add(/\d/.test(key) ? key : (physicalDigit(code, shift) ?? key), nowMs);
    }
    return false;
  }

  /** Разделитель GS внутри кода маркировки: Ctrl+], F8 или Alt и цифры. true: нажатие сделал сканер. */
  handleControl(event: ScanKey, nowMs: number): boolean {
    if (!this.handler || isNewScan(nowMs, this.lastKeyAt, MARK_PAUSE_MS)) return false;
    this.lastKeyAt = Math.max(this.lastKeyAt, nowMs);
    return this.mark.feed(event, nowMs);
  }

  private clear(): void {
    this.buffer.clear();
    this.mark.reset();
  }

  parseWeight(barcode: string) {
    return parseWeightBarcode(barcode);
  }

  private onWindowKey = (event: KeyboardEvent): void => {
    if (event.metaKey || ((event.ctrlKey || event.altKey) && !isScannerControl(event))) return;
    if (shouldYieldKeyboard(this.currentGuard(event.target))) return this.clear();
    if (event.ctrlKey || event.altKey || event.key === "F8") {
      if (this.handleControl(event, pressedAt(event))) event.preventDefault();
      return;
    }
    // курсор ушёл из поля: возвращаем его до того, как символ напечатается, чтобы и медленный сканер попал в поле
    if (event.key.length === 1) this.ensureFocus();
    const field = isBarcodeInput(event.target as HTMLElement | null) ? (event.target as HTMLInputElement).value : "";
    if (this.handleKey(event.key, pressedAt(event), event.code, event.shiftKey, field.trim())) {
      // Enter от сканера не должен дойти до кассы: там Enter отправляет чек на ՀԴՄ
      event.preventDefault();
      event.stopPropagation();
    }
    if (event.key === this.config.terminatorKey) this.ensureFocus();
  };

  private onFocusIn = (event: FocusEvent): void => {
    if (shouldYieldKeyboard(this.currentGuard(event.target))) return this.clear();
    window.setTimeout(() => this.ensureFocus(), 0);
  };
}

/** Сканер на экранах вне кассы (приёмка). Возвращает функцию, которая отключает прослушивание. */
export function listenForScans(onScan: BarcodeScanHandler, isBlocked: () => boolean): () => void {
  return attachScanner(window as unknown as ScanTarget, onScan, isBlocked);
}
