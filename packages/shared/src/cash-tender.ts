import { roundMoney } from "./money.js";

export const AMD_BANKNOTES = [500, 1000, 2000, 5000, 10000, 20000] as const;

export type PaymentMethod = "cash" | "card" | "idram" | "mixed" | "credit";

export type CashTenderStatus = "empty" | "short" | "exact" | "change";

export interface CashTenderResult {
  cashDueAmd: number;
  tenderedAmd: number;
  changeAmd: number;
  remainingAmd: number;
  status: CashTenderStatus;
}

export interface FiscalPaymentSplit {
  cashAmd: number;
  cardAmd: number;
  idramAmd: number;
}

const MAX_TENDER_DIGITS = 9;

export function normalizeAmd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return roundMoney(value);
}

export function parseTenderInput(raw: string): number {
  const digits = raw.replace(/\D/g, "").slice(0, MAX_TENDER_DIGITS);
  if (!digits) return 0;
  return normalizeAmd(Number(digits));
}

/** 1 234 или 1 234.50: сотые видны, только если они есть (весовой товар, скидка), как на чеке ՀԴՄ. */
export function formatAmdAmount(amount: number): string {
  const rounded = roundMoney(amount);
  const sign = rounded < 0 ? "-" : "";
  const [whole = "0", cents = "00"] = Math.abs(rounded).toFixed(2).split(".");
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${sign}${digits}${cents === "00" ? "" : `.${cents}`}`;
}

export function applyTenderKey(current: string, key: string): string {
  const digits = current.replace(/\D/g, "").slice(0, MAX_TENDER_DIGITS);
  if (key === "C" || key === "Clear") return "";
  if (key === "⌫" || key === "Backspace") return digits.slice(0, -1);
  if (key === "00") {
    if (!digits || digits === "0") return digits;
    return (digits + "00").slice(0, MAX_TENDER_DIGITS);
  }
  if (/^\d$/.test(key)) {
    if (digits === "0") return key;
    return (digits + key).slice(0, MAX_TENDER_DIGITS);
  }
  return digits;
}

export function addBanknote(tenderedAmd: number, noteAmd: number): number {
  return roundMoney(normalizeAmd(tenderedAmd) + normalizeAmd(noteAmd));
}

export function cashDueForPayment(method: PaymentMethod, totalAmd: number, cashPartAmd: number): number {
  const total = normalizeAmd(totalAmd);
  if (method === "cash") return total;
  // в смешанной оплате остальное идёт на карту, при продаже в долг остаётся за покупателем
  if (method === "mixed" || method === "credit") return Math.min(total, normalizeAmd(cashPartAmd));
  return 0;
}

export function fiscalPaymentSplit(
  method: Exclude<PaymentMethod, "credit">,
  totalAmd: number,
  cashPartAmd: number
): FiscalPaymentSplit {
  const total = normalizeAmd(totalAmd);
  if (method === "cash") return { cashAmd: total, cardAmd: 0, idramAmd: 0 };
  if (method === "card") return { cashAmd: 0, cardAmd: total, idramAmd: 0 };
  if (method === "idram") return { cashAmd: 0, cardAmd: 0, idramAmd: total };
  const cashAmd = Math.min(total, normalizeAmd(cashPartAmd));
  return { cashAmd, cardAmd: roundMoney(total - cashAmd), idramAmd: 0 };
}

/**
 * Смешанная оплата: кассир вводит одну сумму, наличные, остальное идёт на карту.
 * Если наличных нет или они закрывают весь чек, это не смешанная оплата, и карту трогать нельзя.
 */
export function isMixedSplit(totalAmd: number, cashAmd: number): boolean {
  const cash = normalizeAmd(cashAmd);
  return cash > 0 && cash < normalizeAmd(totalAmd);
}

export function calculateCashTender(cashDueAmd: number, tenderedAmd: number): CashTenderResult {
  const due = normalizeAmd(cashDueAmd);
  const tendered = normalizeAmd(tenderedAmd);
  if (due <= 0) {
    return {
      cashDueAmd: 0,
      tenderedAmd: tendered,
      changeAmd: 0,
      remainingAmd: 0,
      status: "empty",
    };
  }
  if (tendered <= 0) {
    return {
      cashDueAmd: due,
      tenderedAmd: 0,
      changeAmd: 0,
      remainingAmd: 0,
      status: "empty",
    };
  }
  if (tendered < due) {
    return {
      cashDueAmd: due,
      tenderedAmd: tendered,
      changeAmd: 0,
      remainingAmd: roundMoney(due - tendered),
      status: "short",
    };
  }
  const changeAmd = roundMoney(tendered - due);
  return {
    cashDueAmd: due,
    tenderedAmd: tendered,
    changeAmd,
    remainingAmd: 0,
    status: changeAmd === 0 ? "exact" : "change",
  };
}

export function effectiveTenderedAmd(tenderedAmd: number, cashDueAmd: number): number {
  const tendered = normalizeAmd(tenderedAmd);
  return tendered > 0 ? tendered : normalizeAmd(cashDueAmd);
}
