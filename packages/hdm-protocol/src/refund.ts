export type RefundMethodPreference = "proportional" | "cash" | "card";

export interface OriginalSalePayments {
  /** Original cash paid in AMD. */
  cashPaid: number;
  /** Original card (cashless) paid in AMD. */
  cardPaid: number;
  /** Cash already refunded in prior partial returns (default 0). */
  alreadyRefundedCash?: number;
  /** Card already refunded in prior partial returns (default 0). */
  alreadyRefundedCard?: number;
}

export interface RefundSplit {
  cashAmountForReturn: number;
  cardAmountForReturn: number;
}

export class RefundValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefundValidationError";
  }
}

/** Round to integer AMD (Armenian Dram has no fractional subunit in retail cash/card). */
export function roundAmd(amount: number): number {
  return Math.round(amount);
}

/**
 * Splits a customer refund between cash and card without ever exceeding
 * the remaining refundable cash or card balances of the original sale.
 *
 * Default behavior for mixed-payment receipts is proportional splitting,
 * preventing the bug of dumping the entire refund into cash whenever cashPaid > 0.
 */
export function calculateRefundSplit(
  sale: OriginalSalePayments,
  refundAmount: number,
  preferredMethod: RefundMethodPreference = "proportional"
): RefundSplit {
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    throw new RefundValidationError("Refund amount must be a positive finite number");
  }
  if (!Number.isFinite(sale.cashPaid) || sale.cashPaid < 0) {
    throw new RefundValidationError("Original cashPaid must be >= 0");
  }
  if (!Number.isFinite(sale.cardPaid) || sale.cardPaid < 0) {
    throw new RefundValidationError("Original cardPaid must be >= 0");
  }

  const refundedCash = sale.alreadyRefundedCash ?? 0;
  const refundedCard = sale.alreadyRefundedCard ?? 0;
  if (refundedCash < 0 || refundedCard < 0) {
    throw new RefundValidationError("Already refunded amounts must be >= 0");
  }

  const remainingCash = roundAmd(sale.cashPaid - refundedCash);
  const remainingCard = roundAmd(sale.cardPaid - refundedCard);
  if (remainingCash < 0 || remainingCard < 0) {
    throw new RefundValidationError("Already refunded amount exceeds original payment");
  }

  const target = roundAmd(refundAmount);
  const remainingTotal = remainingCash + remainingCard;
  if (target <= 0) {
    throw new RefundValidationError("Rounded refund amount must be > 0 AMD");
  }
  if (target > remainingTotal) {
    throw new RefundValidationError(
      `Refund amount (${target} AMD) exceeds remaining refundable balance (${remainingTotal} AMD)`
    );
  }

  if (remainingCash === 0) {
    return { cashAmountForReturn: 0, cardAmountForReturn: target };
  }
  if (remainingCard === 0) {
    return { cashAmountForReturn: target, cardAmountForReturn: 0 };
  }
  if (target === remainingTotal) {
    return { cashAmountForReturn: remainingCash, cardAmountForReturn: remainingCard };
  }

  if (preferredMethod === "cash") {
    const cash = Math.min(remainingCash, target);
    return { cashAmountForReturn: cash, cardAmountForReturn: target - cash };
  }

  if (preferredMethod === "card") {
    const card = Math.min(remainingCard, target);
    return { cashAmountForReturn: target - card, cardAmountForReturn: card };
  }

  // Proportional split with clamping so neither channel exceeds its remaining cap
  const rawCash = roundAmd((target * remainingCash) / remainingTotal);
  const minCash = Math.max(0, target - remainingCard);
  const maxCash = Math.min(remainingCash, target);
  const cash = Math.min(maxCash, Math.max(minCash, rawCash));
  const card = target - cash;

  return { cashAmountForReturn: cash, cardAmountForReturn: card };
}
