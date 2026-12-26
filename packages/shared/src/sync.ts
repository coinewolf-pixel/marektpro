export type OutboxEventType =
  | "SALE_COMPLETED"
  | "RETURN_COMPLETED"
  | "CASH_OP_RECORDED"
  | "SHIFT_OPENED"
  | "SHIFT_CLOSED"
  | "PRODUCT_UPSERTED"
  | "PRODUCT_DELETED";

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
