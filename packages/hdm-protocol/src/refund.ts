import { roundMoney } from "@marketpro/shared";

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

  const remainingCash = roundMoney(sale.cashPaid - refundedCash);
  const remainingCard = roundMoney(sale.cardPaid - refundedCard);
  if (remainingCash < 0 || remainingCard < 0) {
    throw new RefundValidationError("Already refunded amount exceeds original payment");
  }

  const target = roundMoney(refundAmount);
  const remainingTotal = roundMoney(remainingCash + remainingCard);
  if (target <= 0) {
    throw new RefundValidationError("Rounded refund amount must be > 0");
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
    return { cashAmountForReturn: cash, cardAmountForReturn: roundMoney(target - cash) };
  }

  if (preferredMethod === "card") {
    const card = Math.min(remainingCard, target);
    return { cashAmountForReturn: roundMoney(target - card), cardAmountForReturn: card };
  }

  // Proportional split with clamping so neither channel exceeds its remaining cap
  // наличные отдают из ящика целыми драмами, сотые остаются на карте
  const rawCash = Math.round((target * remainingCash) / remainingTotal);
  const minCash = Math.max(0, roundMoney(target - remainingCard));
  const maxCash = Math.min(remainingCash, target);
  const cash = Math.min(maxCash, Math.max(minCash, rawCash));
  const card = roundMoney(target - cash);

  return { cashAmountForReturn: cash, cardAmountForReturn: card };
}
