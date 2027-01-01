import { roundMoney, sumMoney, tillName } from "@marketpro/shared";
import { ACTION_GROUPS, ACTION_KINDS, type ActionKind } from "./action-kinds";
import { prismaEnabled } from "./db-mode";
import { periodBounds, type Period } from "./period";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import type { ActionLog, CashOp, DatabaseShape, Delivery, Receipt, Shift } from "./types";

/** Журнал владельца: то, что записал сайт, вместе с возвратами, скидками, сменами и складскими документами. */
export interface JournalRow extends Pick<ActionLog, "id" | "at" | "who" | "whoId" | "kind" | "title" | "changes" | "qty" | "unit" | "note" | "amountAmd"> {
  branch: string;
  till: string;
}

/** Больше строк за раз не читаем: дальше владелец сужает срок. */
export const JOURNAL_MAX = 3000;
const ITEMS_NAMED = 3;

type Sold = Pick<Receipt, "id" | "type" | "branchId" | "terminalId" | "shiftId" | "totalAmd" | "hdmRseq" | "createdAt"> & { items: Array<{ productName: string; discountAmd: number; discountBy?: string | null }> };
type Facts = { receipts: Sold[]; shifts: Shift[]; cashOps: CashOp[]; deliveries: Delivery[]; cashier: Map<string, string> };

async function facts(storeId: string, fromIso: string, toIso: string): Promise<Facts> {
  const inside = (at: string | null) => at !== null && at >= fromIso && at < toIso;
  if (!prismaEnabled()) {
    const all = Number.MAX_SAFE_INTEGER;
    const pages = await readDb({ store: storeId, sales: { page: { limit: all }, shiftPage: { limit: all } }, deliveries: { latest: { limit: all } } });
    const { cashOps } = await readDb({ store: storeId, sales: { closing: pages.shifts.map((s) => s.id) } });
    return {
      receipts: pages.receipts.filter((r) => inside(r.createdAt) && (r.type === "return" || r.items.some(byHand))),
      shifts: pages.shifts.filter((s) => inside(s.openedAt) || inside(s.closedAt)),
      cashOps: cashOps.filter((c) => inside(c.createdAt)),
      deliveries: pages.deliveries.filter((d) => inside(d.createdAt)),
      cashier: new Map(pages.shifts.map((s) => [s.id, s.cashierId])),
    };
  }
  const client = getPrismaClient();
  const range = { gte: new Date(fromIso), lt: new Date(toIso) };
  const newest = { take: JOURNAL_MAX, orderBy: { createdAt: "desc" as const } };
  const [receipts, shifts, cashOps, { deliveries }] = await Promise.all([
    client.receipt.findMany({
      where: { storeId, createdAt: range, OR: [{ type: "return" }, { items: { some: { discountAmd: { gt: 0 }, OR: [{ discountBy: null }, { discountBy: "manual" }] } } }] }, ...newest,
      select: { id: true, type: true, branchId: true, terminalId: true, shiftId: true, totalAmd: true, hdmRseq: true, createdAt: true, items: { select: { productName: true, discountAmd: true, discountBy: true }, orderBy: { rpid: "asc" } } },
    }),
    client.shift.findMany({ where: { storeId, OR: [{ openedAt: range }, { closedAt: range }] }, take: JOURNAL_MAX, orderBy: { openedAt: "desc" } }),
    client.cashOp.findMany({ where: { storeId, createdAt: range }, ...newest }),
    readDb({ store: storeId, deliveries: { latest: { limit: JOURNAL_MAX, from: fromIso } } }),
  ]);
  const known = new Map(shifts.map((s) => [s.id, s.cashierId]));
  const lost = [...new Set([...receipts, ...cashOps].map((row) => row.shiftId))].filter((id) => !known.has(id));
  for (const s of lost.length > 0 ? await client.shift.findMany({ where: { storeId, id: { in: lost } }, select: { id: true, cashierId: true } }) : []) known.set(s.id, s.cashierId);
  return {
    receipts: receipts.map((r) => ({ ...r, totalAmd: Number(r.totalAmd), createdAt: r.createdAt.toISOString(), items: r.items.map((i) => ({ ...i, discountAmd: Number(i.discountAmd) })) })),
    shifts: shifts.map((s) => ({ ...s, openedAt: s.openedAt.toISOString(), closedAt: s.closedAt?.toISOString() ?? null, expectedCashAmd: s.expectedCashAmd === null ? null : Number(s.expectedCashAmd) })),
    cashOps: cashOps.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
    deliveries: deliveries.filter((d) => inside(d.createdAt)),
    cashier: known,
  };
}

/** Скидку поставил человек. По правилам и картам касса ставит их сама, в журнале им не место. */
const byHand = (i: { discountAmd: number; discountBy?: string | null }) => i.discountAmd > 0 && (!i.discountBy || i.discountBy === "manual");
const named = (items: Sold["items"]) => items.slice(0, ITEMS_NAMED).map((i) => i.productName).join(", ") + (items.length > ITEMS_NAMED ? "…" : "");

export async function readJournal(storeId: string, period: Period, locale: "hy" | "ru" = "hy"): Promise<{ rows: JournalRow[]; cut: boolean }> {
  const { fromIso, toIso } = periodBounds(period);
  const [db, found] = await Promise.all([readDb({ store: storeId, actions: { from: fromIso, to: toIso } }), facts(storeId, fromIso, toIso)]);
  const place = (branchId: string | null, till: string) => ({ branch: branchNames(db).get(branchId ?? "") ?? "", till: till ? tillName(till, locale) : "" });
  const names = new Map(db.branches.map((b) => [b.id, b.name]));
  const tills = new Map(db.terminals.map((t) => [t.id, t.name]));
  const people = new Map(db.users.map((u) => [u.id, u.name]));
  const blank = { title: "", changes: [], qty: 1, unit: "", note: "", amountAmd: null };
  const byShift = (row: { shiftId: string; branchId: string; terminalId: string }) => {
    const whoId = found.cashier.get(row.shiftId) || null;
    return { whoId, who: (whoId && people.get(whoId)) || "", ...place(row.branchId, tills.get(row.terminalId) ?? "") };
  };
  const inside = (at: string) => at >= fromIso && at < toIso;
  const rows: JournalRow[] = [
    ...db.actions.map(({ storeId: _store, branchId, till, titleRu, ...row }) => ({ ...row, title: (locale === "ru" && titleRu) || row.title, ...place(branchId, till) })),
    ...found.receipts.map((r): JournalRow => {
      const kind: ActionKind = r.type === "return" ? "return" : "discount";
      const items = kind === "return" ? r.items : r.items.filter(byHand);
      return { ...blank, id: `${kind}:${r.id}`, at: r.createdAt, kind, title: named(items), note: r.hdmRseq ? `№ ${r.hdmRseq}` : "", amountAmd: kind === "return" ? r.totalAmd : roundMoney(sumMoney(items.map((i) => i.discountAmd))), ...byShift(r) };
    }),
    ...found.shifts.flatMap((s): JournalRow[] => {
      const own = { ...blank, ...byShift({ shiftId: s.id, branchId: s.branchId, terminalId: s.terminalId }) };
      return [
        ...(inside(s.openedAt) ? [{ ...own, id: `open:${s.id}`, at: s.openedAt, kind: "shift_open" as const, amountAmd: s.openingCashAmd }] : []),
        ...(s.closedAt && inside(s.closedAt) ? [{ ...own, id: `close:${s.id}`, at: s.closedAt, kind: "shift_close" as const, amountAmd: s.closingCashAmd, note: shortage(s) }] : []),
      ];
    }),
    ...found.cashOps.map((c): JournalRow => ({ ...blank, id: `cash:${c.id}`, at: c.createdAt, kind: c.isCashIn ? "cash_in" : "cash_out", title: c.description ?? "", amountAmd: c.amountAmd, ...byShift(c) })),
    ...found.deliveries.map((d): JournalRow => ({
      ...blank, id: `doc:${d.id}`, at: d.createdAt, kind: d.kind, title: d.kind === "transfer" ? `№ ${d.number} → ${names.get(d.toBranchId ?? "") ?? ""}` : [d.supplier, d.number].filter(Boolean).join(", "), who: d.author, whoId: [...people].find(([, name]) => name === d.author)?.[0] ?? null,
      amountAmd: d.kind === "count" ? roundMoney(d.surplusAmd - d.shortageAmd) : d.totalAmd, ...place(d.branchId, ""),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { rows: rows.slice(0, JOURNAL_MAX), cut: rows.length > JOURNAL_MAX };
}

const branchNames = (db: DatabaseShape) => new Map(db.branches.length > 1 ? db.branches.map((b) => [b.id, b.name]) : []);
/** Сколько денег не сошлось при закрытии смены. */
const shortage = (s: Shift) => (s.closingCashAmd === null || s.expectedCashAmd === null || s.closingCashAmd === s.expectedCashAmd ? "" : String(roundMoney(s.closingCashAmd - s.expectedCashAmd)));

export const kindsOf = (group: string | null): readonly ActionKind[] => (group && group in ACTION_GROUPS ? ACTION_GROUPS[group as keyof typeof ACTION_GROUPS] : ACTION_KINDS);
