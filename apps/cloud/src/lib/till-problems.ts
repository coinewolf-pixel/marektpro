import { prismaEnabled } from "./db-mode";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";

export interface TillProblemRow {
  id: string;
  storeId: string;
  terminalId: string;
  area: string;
  message: string;
  userName: string;
  amountAmd: number | null;
  at: string;
}

const SHOWN = 200;

function toRow(event: { id: string; storeId: string; terminalId: string; receivedAt: string }, payload: Record<string, unknown>): TillProblemRow {
  return {
    id: event.id,
    storeId: event.storeId,
    terminalId: event.terminalId,
    area: String(payload.area ?? ""),
    message: String(payload.message ?? ""),
    userName: String(payload.userName ?? ""),
    amountAmd: payload.amountAmd == null ? null : Number(payload.amountAmd),
    at: typeof payload.at === "string" ? payload.at : event.receivedAt,
  };
}

/** Ошибки касс, новые сверху: одного магазина или всех (для владельца платформы). */
export async function tillProblems(storeId?: string): Promise<TillProblemRow[]> {
  if (prismaEnabled()) {
    const rows = await getPrismaClient().syncEvent.findMany({
      where: { eventType: "TILL_PROBLEM", ...(storeId ? { storeId } : {}) },
      orderBy: { receivedAt: "desc" },
      take: SHOWN,
    });
    return rows.map((row) => toRow({ ...row, receivedAt: row.receivedAt.toISOString() }, (row.payloadJson ?? {}) as Record<string, unknown>));
  }
  const stores = storeId ? [storeId] : (await readDb({ everyone: true })).stores.map((s) => s.id);
  const found: TillProblemRow[] = [];
  for (const id of stores) {
    const { syncEvents } = await readDb({ store: id, events: { problems: true } });
    found.push(...syncEvents.filter((e) => e.eventType === "TILL_PROBLEM").map((e) => toRow(e, e.payload)));
  }
  return found.sort((a, b) => b.at.localeCompare(a.at)).slice(0, SHOWN);
}
