import type { OutboxEvent } from "@marketpro/shared";
import { getStoreByToken, ingestSyncEvents } from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { sessionFromRequest } from "@/lib/rbac-http";

export interface SyncPushRequest {
  events: OutboxEvent[];
  deviceId?: string;
  branchId?: string;
  storePublicId?: string;
  terminalPublicId?: string;
}

export interface SyncPushResponse {
  acceptedKeys: string[];
  duplicateKeys: string[];
}

async function storeIdFromRequest(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-store-token");
  if (token) return (await getStoreByToken(token))?.id ?? null;
  return sessionFromRequest(request)?.storeId ?? null;
}

/**
 * POST /api/sync/push
 * Accepts offline outbox batches from Windows .exe tills and deduplicates strictly
 * by OutboxEvent.idempotencyKey. Desktop tills must send deviceId + branchId.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const storeId = await storeIdFromRequest(request);
    if (!storeId) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    }
    const body = await readJson<SyncPushRequest>(request);
    const events = Array.isArray(body?.events) ? body.events : [];
    const result = await ingestSyncEvents(storeId, events, {
      deviceId: body.deviceId,
      branchId: body.branchId,
    });
    return ok(result satisfies SyncPushResponse);
  } catch (error) {
    return handleDomain(error);
  }
}
