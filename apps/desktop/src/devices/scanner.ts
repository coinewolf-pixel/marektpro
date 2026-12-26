/**
 * USB/HID Barcode Scanner (Keyboard-Wedge) Driver Interface & Stub.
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

  constructor(private readonly config: BarcodeScannerConfig = DEFAULT_SCANNER_CONFIG) {}

  start(onScan: BarcodeScanHandler): void {
    this.handler = onScan;
    // Renderer wires global window.addEventListener('keydown', this.handleKey)
  }

  stop(): void {
    this.handler = null;
    this.buffer = "";
  }

  ensureFocus(): void {
    // Renderer focuses the hidden/primary barcode input without stealing active modal edits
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
}
