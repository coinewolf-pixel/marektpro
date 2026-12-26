import { parseWeightBarcode } from "@marketpro/shared";
import {
  BARCODE_INPUT_ID,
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

export class HidKeyboardWedgeScanner implements BarcodeScannerDriver {
  private buffer = "";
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
    this.buffer = "";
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

  handleKey(key: string, nowMs: number): void {
    if (!this.handler) return;
    if (nowMs - this.lastKeyAt > this.config.maxInterKeyMs) {
      this.buffer = "";
    }
    this.lastKeyAt = nowMs;

    if (key === this.config.terminatorKey) {
      const scanned = this.buffer.trim();
      this.buffer = "";
      if (scanned.length >= this.config.minLength) {
        this.handler(scanned);
      }
      return;
    }

    if (key.length === 1) {
      this.buffer += key;
    }
  }

  parseWeight(barcode: string) {
    return parseWeightBarcode(barcode);
  }

  private onWindowKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (shouldYieldKeyboard(this.currentGuard(event.target))) {
      this.buffer = "";
      return;
    }
    this.handleKey(event.key, Date.now());
    if (event.key === this.config.terminatorKey && this.buffer.length === 0) {
      this.ensureFocus();
    }
  };

  private onFocusIn = (event: FocusEvent): void => {
    if (shouldYieldKeyboard(this.currentGuard(event.target))) {
      this.buffer = "";
      return;
    }
    window.setTimeout(() => this.ensureFocus(), 0);
  };
}
