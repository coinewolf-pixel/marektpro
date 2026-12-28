import type { CartLine } from "./types.js";

/** Cart is cleared only after a real ՀԴՄ-confirmed sale. Failures keep every line. */
export function cartAfterFiscalCheckout(cart: CartLine[], outcome: "confirmed" | "failed"): CartLine[] {
  return outcome === "confirmed" ? [] : cart.map((line) => ({ ...line }));
}

/** Drop a leftover paid banner as soon as the next customer’s cart starts. */
export function successBannerAfterCartChange(banner: string | null, nextCart: CartLine[]): string | null {
  return nextCart.length > 0 ? null : banner;
}

export function localizeCheckoutError(message: string, copy: {
  hdmNotConfigured: string;
  hdmMissingFiscal: string;
  failedPrefix: string;
  cashRejected: string;
  mixedSplit: string;
  shiftClosed: string;
  /** Остальные сообщения главного процесса словами для кассира. */
  describe?: (message: string) => string;
}): string {
  if (message.includes("SHIFT_CLOSED")) return copy.shiftClosed;
  if (message.includes("MIXED_SPLIT")) return copy.mixedSplit;
  // эти два ответа уже говорят, что делать: «оплата не прошла» перед ними только запутала бы
  if (/HDM_NOT_PRINTED|HDM_UNCONFIRMED/.test(message)) return copy.describe?.(message) ?? message;
  if (message.includes("HDM_NOT_CONFIGURED")) return copy.hdmNotConfigured;
  if (message.includes("HDM_MISSING_FISCAL")) return copy.hdmMissingFiscal;
  // ՀԴՄ отклоняет наличную сумму (188), хотя суммы верны: понятный текст вместо технического журнала
  if (/response code 188\b/.test(message) && !/cash=0 /.test(message)) return `${copy.failedPrefix} ${copy.cashRejected}`.trim();
  const cleaned = message.replace(/^Error invoking remote method '[^']+':\s*/i, "").replace(/^Error:\s*/i, "");
  return `${copy.failedPrefix} ${copy.describe?.(cleaned) ?? cleaned}`.trim();
}
