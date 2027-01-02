export type OutboxEventType =
  | "SALE_COMPLETED"
  | "RETURN_COMPLETED"
  /** Заказ завели, изменили или отменили: { order } без авансов, они приходят чеками */
  | "ORDER_SAVED"
  /** Чек «Կանխավճար»: { receiptId, shiftId, orderId, customerId, cashAmd, cardAmd, fiscal } */
  | "ADVANCE_COMPLETED"
  /** Аванс вернули: { receiptId, originalReceiptId, shiftId, orderId, cashAmd, cardAmd, fiscal } */
  | "ADVANCE_RETURNED"
  | "CASH_OP_RECORDED"
  | "SHIFT_OPENED"
  | "SHIFT_CLOSED"
  | "PRODUCT_UPSERTED"
  | "PRODUCT_DELETED"
  /** Карта покупателя, выданная на кассе: { id, name, phone, code } */
  | "CUSTOMER_SAVED"
  /** Приход, списание или пересчёт на кассе: { batchId, type, note, lines: [{ productId, qty, costPriceAmd? }] } */
  | "STOCK_MOVED"
  /** Однократно: остатки кассы, накопленные до появления общего склада: { lines: [{ productId, qty }] } */
  | "STOCK_SNAPSHOT"
  /** Что не получилось на кассе: { problemId, area, message, userName, amountAmd, at } */
  | "TILL_PROBLEM";

/** Возможность облака, без которой касса придерживает складские события. */
export const CLOUD_FEATURE_STOCK = "stock";

export type OutboxStatus = "pending" | "syncing" | "synced" | "failed";

export interface OutboxEvent<TPayload = Record<string, unknown>> {
  id: string;
  idempotencyKey: string;
  storeId: string;
  terminalId: string;
  eventType: OutboxEventType;
  payload: TPayload;
  createdAt: string;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
}

export function generateIdempotencyKey(): string {
  return crypto.randomUUID();
}

export function createOutboxEvent<TPayload>(input: {
  storeId: string;
  terminalId: string;
  eventType: OutboxEventType;
  payload: TPayload;
  idempotencyKey?: string;
}): OutboxEvent<TPayload> {
  const id = crypto.randomUUID();
  return {
    id,
    idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
    storeId: input.storeId,
    terminalId: input.terminalId,
    eventType: input.eventType,
    payload: input.payload,
    createdAt: new Date().toISOString(),
    status: "pending",
    attempts: 0,
    lastError: null,
  };
}
