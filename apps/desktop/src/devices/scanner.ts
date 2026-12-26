import { parseWeightBarcode } from "@marketpro/shared";

/**
 * USB/HID Barcode Scanner (Keyboard-Wedge) Driver.
 *
 * Retail UX invariant: attaches a global keydown listener in the renderer with
 * inter-keystroke timing (< maxInterKeyMs) and auto-focus recovery so the cashier
 * never loses scanner input even when modals or buttons are clicked.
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

  constructor(private readonly config: BarcodeScannerConfig = DEFAULT_SCANNER_CONFIG) {}

  setFocusTarget(getter: () => HTMLElement | null): void {
    this.focusTarget = getter;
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

  ensureFocus(): void {
    const el = this.focusTarget?.() ?? (typeof document !== "undefined" ? document.getElementById("barcode-input") : null);
    if (el && typeof (el as HTMLElement).focus === "function") {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      const tag = active && "tagName" in active ? String((active as HTMLElement).tagName) : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        const id = (active as HTMLElement).id;
        if (id && id !== "barcode-input") return;
      }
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
    this.handleKey(event.key, Date.now());
    if (event.key === this.config.terminatorKey && this.buffer.length === 0) {
      this.ensureFocus();
    }
  };

  private onFocusIn = (): void => {
    window.setTimeout(() => this.ensureFocus(), 0);
  };
}
