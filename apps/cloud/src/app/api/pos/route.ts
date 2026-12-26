import { hasPermission } from "@marketpro/shared";
import {
  completeSale,
  currentShift,
  getQueues,
  getTerminal,
  listProducts,
  lookupBarcode,
  openShift,
  previewSale,
  saveQueue,
} from "@/lib/domain";
import { handleDomain, ok, readJson } from "@/lib/api";
import { requirePermission, requireSession, stripCost } from "@/lib/rbac-http";
import type { QueueLine } from "@/lib/types";

export async function GET(request: Request) {
  const session = requirePermission(request, "pos");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const barcode = url.searchParams.get("barcode");
  if (barcode) {
    return ok({ match: lookupBarcode(session.storeId, barcode) });
  }
  return ok({
    products: listProducts(session.storeId).map((p) => stripCost(session.role, p)),
    queues: getQueues(session.storeId),
    shift: currentShift(session.storeId) ?? null,
    terminal: getTerminal(session.storeId) ?? null,
  });
}

export async function POST(request: Request) {
  const session = requireSession(request);
  if (session instanceof Response) return session;
  if (!hasPermission(session.role, "pos")) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  try {
    const body = await readJson<{
      action: "preview" | "sale" | "queue" | "openShift";
      lines?: QueueLine[];
      cashAmd?: number;
      cardAmd?: number;
      idramAmd?: number;
      slot?: number;
      openingCashAmd?: number;
      idempotencyKey?: string;
    }>(request);

    if (body.action === "openShift") {
      const shift = await openShift(session.storeId, session.userId, body.openingCashAmd ?? 0);
      return ok({ shift });
    }
    if (body.action === "queue") {
      const queue = await saveQueue(session.storeId, session.userId, body.slot ?? 1, body.lines ?? []);
      return ok({ queue });
    }
    if (body.action === "preview") {
      return ok(
        previewSale(session.storeId, body.lines ?? [], {
          cash: body.cashAmd ?? 0,
          card: body.cardAmd ?? 0,
          idram: body.idramAmd ?? 0,
        })
      );
    }
    const receipt = await completeSale(session.storeId, session.userId, {
      lines: body.lines ?? [],
      cashAmd: body.cashAmd ?? 0,
      cardAmd: body.cardAmd ?? 0,
      idramAmd: body.idramAmd ?? 0,
      idempotencyKey: body.idempotencyKey,
    });
    return ok({ receipt });
  } catch (error) {
    return handleDomain(error);
  }
}
