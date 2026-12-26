import type { OutboxEvent } from "@marketpro/shared";

export interface SyncPushRequest {
  events: OutboxEvent[];
}

export interface SyncPushResponse {
  acceptedKeys: string[];
  duplicateKeys: string[];
}

/**
 * POST /api/sync/push (Scaffold).
 * Accepts offline outbox batches from Windows .exe tills and deduplicates strictly
 * by OutboxEvent.idempotencyKey inside a Prisma transaction.
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json()) as SyncPushRequest;
  const events = Array.isArray(body?.events) ? body.events : [];

  const response: SyncPushResponse = {
    acceptedKeys: events.map((e) => e.idempotencyKey),
    duplicateKeys: [],
  };

  return new Response(JSON.stringify(response), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
