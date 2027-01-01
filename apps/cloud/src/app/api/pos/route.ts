import { hasPermission, isMixedSplit, parseEmark } from "@marketpro/shared";
import {
  getQueues,
  listStoreBranches,
  listTillProducts,
  lookupBarcode,
  previewSale,
  saveQueue,
} from "@/lib/domain";
import { branchParam, handleDomain, ok, readJson } from "@/lib/api";
import { discountedLines, issueCard, tillDiscounts } from "@/lib/discounts";
import { DomainError } from "@/lib/domain-error";
import { requirePermission, requireSession, scopedBranchId, scopedTerminalId, stripCost } from "@/lib/rbac-http";
import { enqueueJob, onlineTills } from "@/lib/print-bridge";
import { tillStockAlerts } from "@/lib/till-stock";
import type { SessionPayload } from "@/lib/session";
import type { QueueLine } from "@/lib/types";

/** Кассы (.exe), которые сейчас на связи и видны этому сотруднику. */
function availableTills(session: SessionPayload, branchId: string | null | undefined) {
  const till = scopedTerminalId(session, null);
  return onlineTills(session.storeId, scopedBranchId(session, branchId)).filter((t) => !till || till === "all" || t.terminalId === till);
}

export async function GET(request: Request) {
  const session = requirePermission(request, "pos");
  if (session instanceof Response) return session;
  const url = new URL(request.url);
  const branchId = branchParam(request);
  // лёгкая проверка связи с кассой: без чтения базы
  if (url.searchParams.get("tills")) return ok({ tills: availableTills(session, branchId) });
  const barcode = url.searchParams.get("barcode");
  if (barcode) {
    return ok({ match: await lookupBarcode(session.storeId, barcode, branchId) });
  }
  const goods = await listTillProducts(session.storeId, branchId);
  return ok({
    products: goods.products.map((p) => stripCost(session.role, p)),
    alerts: await tillStockAlerts(session.storeId, goods.branchId, goods.products),
    queues: await getQueues(session.storeId, branchId),
    discounts: await tillDiscounts(session.storeId),
    role: session.role,
    tills: availableTills(session, branchId),
    branches: await listStoreBranches(session.storeId),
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
      action: "sale" | "queue" | "openShift" | "card";
      lines?: QueueLine[];
      customerId?: string | null;
      /** Сумма, которую видит кассир. */
      totalAmd?: number;
      name?: string;
      phone?: string;
      code?: string;
      cashAmd?: number;
      cardAmd?: number;
      paymentMethod?: "cash" | "card" | "mixed";
      terminalId?: string;
      partnerTin?: string | null;
      slot?: number;
      openingCashAmd?: number;
      idempotencyKey?: string;
      branchId?: string;
    }>(request);

    if (body.action === "card") return ok({ card: await issueCard(session.storeId, body) });
    if (body.action === "openShift" || body.action === "sale") {
      const till = availableTills(session, body.branchId).find((t) => t.terminalId === body.terminalId);
      if (!till) return ok({ error: "till_offline" }, 409);

      if (body.action === "openShift") {
        const job = enqueueJob({
          id: body.idempotencyKey,
          storeId: session.storeId,
          terminalId: till.terminalId,
          kind: "openShift",
          userId: session.userId,
          payload: { openingCashAmd: Math.max(0, Math.round(body.openingCashAmd ?? 0)) },
        });
        return ok({ jobId: job.id });
      }

      const method = body.paymentMethod ?? "cash";
      const asked = (body.lines ?? []).filter((l) => l.qty > 0);
      if (asked.length === 0) return ok({ error: "empty_cart" }, 400);
      if (asked.some((l) => l.marks?.some((code) => parseEmark(String(code))?.code !== code))) return ok({ error: "EMARK_REJECTED" }, 400);
      const cash = method === "cash" ? Number.MAX_SAFE_INTEGER : method === "mixed" ? Math.max(0, Math.round(body.cashAmd ?? 0)) : 0;
      // смену и ՀԴՄ проверяет сама касса: у неё самое свежее состояние; цены берём из каталога сервера, а не из браузера
      const { lines, customerId } = await discountedLines(session.storeId, session.role, asked, body.customerId, till.branchId).catch((error: unknown) => {
        if (error instanceof DomainError && /^DISCOUNT_/.test(error.message)) return { lines: null, customerId: error.message };
        throw error;
      });
      if (!lines) return ok({ error: customerId }, 400);
      const preview = await previewSale(session.storeId, lines, { cash: 0, card: 0, idram: 0 }, till.branchId, till.terminalId);
      if (!preview.ok) return ok({ error: preview.error }, 400);
      // цену или скидку изменили, пока чек был открыт: кассир должен увидеть новую сумму до оплаты
      if (body.totalAmd !== undefined && body.totalAmd !== preview.total) return ok({ error: "TOTAL_CHANGED" }, 409);
      if (method === "mixed" && !isMixedSplit(preview.total, cash)) return ok({ error: "MIXED_SPLIT" }, 400);
      const job = enqueueJob({
        id: body.idempotencyKey,
        storeId: session.storeId,
        terminalId: till.terminalId,
        kind: "sale",
        userId: session.userId,
        payload: {
          lines: preview.items.map((item, idx) => ({
            productId: item.product.id,
            qty: item.qty,
            unitPriceAmd: item.price,
            discountPct: lines[idx]?.discountPct ?? 0,
            ...(lines[idx]?.discountBy ? { discountBy: lines[idx]!.discountBy } : {}),
            ...(lines[idx]?.marks?.length ? { marks: lines[idx]!.marks } : {}),
          })),
          paymentMethod: method,
          cashAmd: Math.min(cash, preview.total),
          expectedTotalAmd: preview.total,
          partnerTin: body.partnerTin?.trim() || null,
          customerId,
        },
      });
      return ok({ jobId: job.id });
    }
    if (body.action === "queue") {
      const queue = await saveQueue(session.storeId, session.userId, body.slot ?? 1, body.lines ?? [], body.branchId);
      return ok({ queue });
    }
    return ok({ error: "unknown_action" }, 400);
  } catch (error) {
    return handleDomain(error);
  }
}
