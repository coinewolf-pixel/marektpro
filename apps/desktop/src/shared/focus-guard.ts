/**
 * Keyboard / focus guard for the Windows POS.
 * Scanner wedge listeners and barcode auto-focus must yield whenever the cashier
 * is typing into any real field, modal, login, PIN screen, or non-POS tab.
 */

export const BARCODE_INPUT_ID = "barcode-input";

export interface FocusLike {
  tagName?: string;
  id?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

export interface KeyboardYieldOptions {
  activeElement?: FocusLike | null;
  eventTarget?: FocusLike | null;
  gate?: "activate" | "pin" | "set-pin" | "pos";
  tab?: string;
  modalOpen?: boolean;
  barcodeInputId?: string;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const MODAL_SELECTOR = "[role='dialog'], .modal, [data-focus-lock='true']";

export function isEditableElement(el: FocusLike | null | undefined): boolean {
  if (!el) return false;
  const tag = String(el.tagName || "").toUpperCase();
  if (EDITABLE_TAGS.has(tag)) return true;
  if (el.isContentEditable) return true;
  const contentEditable = el.getAttribute?.("contenteditable");
  return contentEditable != null && contentEditable !== "false";
}

export function isInsideFocusLock(el: FocusLike | null | undefined): boolean {
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest(MODAL_SELECTOR));
}

export function isBarcodeInput(el: FocusLike | null | undefined, barcodeInputId = BARCODE_INPUT_ID): boolean {
  return Boolean(el && String(el.id || "") === barcodeInputId);
}

export function shouldYieldKeyboard(options: KeyboardYieldOptions): boolean {
  if (options.gate && options.gate !== "pos") return true;
  if (options.modalOpen) return true;
  if (options.tab && options.tab !== "pos") return true;

  const barcodeId = options.barcodeInputId ?? BARCODE_INPUT_ID;
  const candidates = [options.activeElement, options.eventTarget];
  for (const el of candidates) {
    if (!el) continue;
    if (isInsideFocusLock(el)) return true;
    if (isEditableElement(el) && !isBarcodeInput(el, barcodeId)) return true;
  }
  return false;
}

export function shouldStealFocusToBarcode(options: KeyboardYieldOptions): boolean {
  if (shouldYieldKeyboard(options)) return false;
  if (options.gate && options.gate !== "pos") return false;
  if (options.tab && options.tab !== "pos") return false;
  if (options.modalOpen) return false;
  const active = options.activeElement;
  if (isEditableElement(active) && !isBarcodeInput(active, options.barcodeInputId ?? BARCODE_INPUT_ID)) {
    return false;
  }
  if (isInsideFocusLock(active)) return false;
  return true;
}

export function readDomFocus(): FocusLike | null {
  if (typeof document === "undefined") return null;
  return (document.activeElement as FocusLike | null) ?? null;
}
