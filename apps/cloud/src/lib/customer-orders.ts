import { createHash } from "node:crypto";
import { byDue, cleanOrder, orderPaid, type OrderAdvance, type OrderDraft, type ShopOrder, type TillOrders } from "@marketpro/shared";
import { operationalBranchId, overlayProduct } from "./chain";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { mutateDb, readDb } from "./persistence";
import type { Advance, DatabaseShape, Shift, Store, StoredOrder } from "./types";

/** Здесь заказы к дате обычное дело; остальные магазины включают их в настройках. */
const ORDER_INDUSTRIES = ["bakery", "flowers_gifts", "furniture"];

const wrong = (code: string, hy: string, ru: string) => new DomainError(code, 400, hy, ru);
const PROBLEMS: Record<string, () => DomainError> = {
  ORDER_LINES: () => wrong("order_lines", "Ավելացրեք ապրանքները և ստուգեք քանակը", "Добавьте товары и проверьте количество"),
  ORDER_NAME: () => wrong("order_name", "Գրեք գնորդի անունը", "Впишите имя покупателя"),
  ORDER_DAY: () => wrong("order_day", "Ընտրեք օրը", "Выберите день"),
};

/** Нужны ли магазину заказы. Без ответа в настройках решает сфера, рецепты или уже принятый заказ. */
export function takesOrders(db: Pick<DatabaseShape, "recipes" | "orders">, store: Store | undefined): boolean {
  if (!store) return false;
  return store.takesOrders ?? (store.industries.some((id) => ORDER_INDUSTRIES.includes(id)) || db.recipes.some((r) => r.deletedAt === null) || db.orders.length > 0);
}

export async function storeTakesOrders(storeId: string): Promise<boolean> {
  const db = await readDb({ store: storeId, orders: true, recipes: true });
  return takesOrders(db, db.stores.find((s) => s.id === storeId));
}

/** Авансы, которые ещё не вернули. */
function advancesOf(advances: readonly Advance[], orderId: string): OrderAdvance[] {
  const returned = new Set(advances.map((a) => a.returnOf));
  return advances
    .filter((a) => a.orderId === orderId && a.returnOf === null && !returned.has(a.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((a) => ({ receiptId: a.id, crn: a.hdmCrn ?? "", rseq: a.hdmRseq ?? 0, cashAmd: a.cashAmd, cardAmd: a.cardAmd, at: a.createdAt }));
}

const withAdvances = ({ storeId: _store, branchId: _branch, ...order }: StoredOrder, advances: readonly Advance[]): ShopOrder => ({ ...order, advances: advancesOf(advances, order.id) });

/** Список для кассы её точки и долги всего магазина; `null`: у кассы он уже такой. */
export function tillOrders(db: Pick<DatabaseShape, "recipes" | "orders" | "advances">, store: Store | undefined, branchId: string | undefined, known: string, debts: Record<string, number>): TillOrders | null {
  const enabled = takesOrders(db, store);
  const list = enabled ? db.orders.filter((o) => o.branchId === branchId).map((o) => withAdvances(o, db.advances)).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const version = createHash("sha256").update(JSON.stringify([enabled, list, debts])).digest("hex").slice(0, 16);
  return version === known ? null : { enabled, list, version, debts };
}

export interface OrderRow extends ShopOrder {
  branchId: string;
  branch: string;
  paidAmd: number;
  /** Сколько авансов вернули. */
  returnedAmd: number;
}

export async function listOrders(storeId: string, branchId: string | null): Promise<OrderRow[]> {
  const db = await readDb({ store: storeId, orders: true });
  const branch = branchId && branchId !== "all" ? operationalBranchId(db, storeId, branchId) : null;
  return db.orders
    .filter((o) => !branch || o.branchId === branch)
    .map((o): OrderRow => {
      const order = withAdvances(o, db.advances);
      return {
        ...order, branchId: o.branchId, branch: db.branches.find((b) => b.id === o.branchId)?.name ?? "", paidAmd: orderPaid(order),
        returnedAmd: orderPaid({ advances: db.advances.filter((a) => a.orderId === o.id && a.returnOf !== null).map((a) => ({ receiptId: a.id, crn: "", rseq: 0, cashAmd: a.cashAmd, cardAmd: a.cardAmd, at: a.createdAt })) }),
      };
    })
    .sort(byDue);
}

/** Сколько товара заказали к этому дню. */
export async function orderedFor(storeId: string, branchId: string | null, day: string): Promise<Map<string, number>> {
  const sums = new Map<string, number>();
  for (const order of await listOrders(storeId, branchId)) {
    if (order.status !== "open" || order.dueOn !== day) continue;
    for (const line of order.lines) sums.set(line.productId, (sums.get(line.productId) ?? 0) + line.qty);
  }
  return sums;
}

export interface OrderInput extends Omit<Partial<OrderDraft>, "lines"> {
  lines?: Array<{ productId?: string; qty?: number }>;
  branchId?: string | null;
  author: string;
}

/** Заказ из кабинета. Цену берём из карточки; у того, что уже заказано, остаётся цена, о которой договорились. */
export async function saveOrder(storeId: string, input: OrderInput): Promise<string> {
  const lines = (Array.isArray(input.lines) ? input.lines : []).map((l) => ({ productId: String(l?.productId ?? ""), qty: Number(l?.qty) }));
  return mutateDb({ store: storeId, orders: { ids: input.id ? [input.id] : [] }, products: { ids: lines.map((l) => l.productId) } }, (db) => {
    const old = input.id ? db.orders.find((o) => o.id === input.id) : undefined;
    const alien = old && input.branchId && input.branchId !== "all" && old.branchId !== input.branchId;
    if (input.id && (!old || alien)) throw new DomainError("not_found", 404);
    if (old && old.status !== "open") throw new DomainError("order_closed", 409, "Պատվերն արդեն փակված է", "Заказ уже закрыт");
    const branchId = old?.branchId ?? operationalBranchId(db, storeId, input.branchId);
    const at = nowIso();
    let fields: ReturnType<typeof cleanOrder>;
    try {
      fields = cleanOrder({
        name: String(input.name ?? ""), phone: String(input.phone ?? ""), dueOn: String(input.dueOn ?? ""), dueTime: String(input.dueTime ?? ""), note: String(input.note ?? ""), customerId: old?.customerId ?? null,
        lines: lines.map(({ productId, qty }) => {
          const agreed = old?.lines.find((l) => l.productId === productId);
          if (agreed) return { ...agreed, qty };
          const card = db.products.find((p) => p.id === productId && p.isActive && !p.isMaterial);
          if (!card) throw new Error("ORDER_LINES");
          const { nameHy, nameRu, unit, salePriceAmd } = overlayProduct(db, card, branchId);
          return { productId, nameHy, nameRu, unit, qty, unitPriceAmd: salePriceAmd, discountPct: 0 };
        }),
      });
    } catch (error) {
      throw PROBLEMS[error instanceof Error ? error.message : ""]?.() ?? error;
    }
    // деньги уже взяли: меньше аванса заказ стоить не может, лишнее сначала возвращают на кассе
    if (old && orderPaid(withAdvances(old, db.advances)) > fields.totalAmd) throw new DomainError("order_overpaid", 409, "Կանխավճարը մեծ է նոր գումարից. նախ վերադարձրեք այն դրամարկղում", "Аванс больше новой суммы: сначала верните его на кассе");
    if (old) {
      Object.assign(old, fields, { updatedAt: at });
      return old.id;
    }
    const id = newId();
    db.orders.push({ id, storeId, branchId, status: "open", receiptId: null, author: input.author, createdAt: at, updatedAt: at, ...fields });
    return id;
  });
}

export async function cancelOrder(storeId: string, id: string, branchId: string | null): Promise<void> {
  await mutateDb({ store: storeId, orders: { ids: [id] } }, (db) => {
    const order = db.orders.find((o) => o.id === id);
    if (!order || (branchId && branchId !== "all" && order.branchId !== branchId)) throw new DomainError("not_found", 404);
    if (order.status !== "open") throw new DomainError("order_closed", 409, "Պատվերն արդեն փակված է", "Заказ уже закрыт");
    if (advancesOf(db.advances, id).length > 0) throw new DomainError("order_has_advance", 409, "Նախ վերադարձրեք կանխավճարը դրամարկղում", "Сначала верните аванс на кассе");
    order.status = "canceled";
    order.updatedAt = nowIso();
  });
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/** Какие заказы и авансы назвала касса. */
export function orderIdsIn(payload: Record<string, unknown>): string[] {
  const order = payload.order as { id?: unknown } | undefined;
  return [payload.orderId, order?.id].filter((id): id is string => typeof id === "string" && id !== "");
}

/** Заказ, принятый или изменённый на кассе. Если в кабинете его успели поправить позже, остаётся поздняя правка. */
export function applyOrderEvent(db: DatabaseShape, storeId: string, payload: Record<string, unknown>, branchId: string): void {
  const draft = (payload.order ?? {}) as Partial<ShopOrder>;
  const id = text(draft.id, 64);
  const old = db.orders.find((o) => o.id === id);
  const now = nowIso();
  const at = typeof draft.updatedAt === "string" && draft.updatedAt < now ? draft.updatedAt : now;
  if (!id || (old && (old.status !== "open" || old.updatedAt > at))) return;
  let fields: ReturnType<typeof cleanOrder>;
  try {
    fields = cleanOrder(draft as OrderDraft);
  } catch {
    return; // такой заказ касса не сохраняет: разбор у них один
  }
  const canceled = draft.status === "canceled" && advancesOf(db.advances, id).length === 0;
  const fresh = { ...fields, status: canceled ? ("canceled" as const) : ("open" as const), updatedAt: at };
  if (old) Object.assign(old, fresh);
  else db.orders.push({ id, storeId, branchId, receiptId: null, author: text(draft.author, 120), createdAt: text(draft.createdAt, 30) || at, ...fresh });
}

/** Чек аванса или его возврата. */
export function applyAdvanceEvent(db: DatabaseShape, storeId: string, event: { idempotencyKey: string; eventType: string }, payload: Record<string, unknown>, shift: Shift, at: string): void {
  const id = text(payload.receiptId, 64);
  if (!id || db.advances.some((a) => a.id === id)) return;
  const fiscal = (payload.fiscal ?? {}) as { crn?: unknown; rseq?: unknown; fiscal?: unknown };
  const sum = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const orderId = text(payload.orderId, 64) || null;
  db.advances.push({
    id, idempotencyKey: event.idempotencyKey, storeId, branchId: shift.branchId, terminalId: shift.terminalId, shiftId: shift.id, orderId, customerId: text(payload.customerId, 64) || null,
    returnOf: event.eventType === "ADVANCE_RETURNED" ? text(payload.originalReceiptId, 64) : null,
    cashAmd: sum(payload.cashAmd), cardAmd: sum(payload.cardAmd),
    hdmCrn: fiscal.crn == null ? null : String(fiscal.crn), hdmRseq: fiscal.rseq == null ? null : sum(fiscal.rseq), hdmFiscal: fiscal.fiscal == null ? null : String(fiscal.fiscal), createdAt: at,
  });
  const order = db.orders.find((o) => o.id === orderId);
  // отменили в кабинете, а касса без связи взяла аванс: деньги получены, заказ снова открыт
  if (order && order.status === "canceled" && event.eventType === "ADVANCE_COMPLETED") order.status = "open";
}

/** Заказ выдали или вернули: он закрывается и открывается вместе с чеком. */
export function settleOrder(db: DatabaseShape, orderId: unknown, receiptId: string | null, at: string): void {
  const order = typeof orderId === "string" ? db.orders.find((o) => o.id === orderId) : undefined;
  if (!order) return;
  order.status = receiptId ? "done" : "open";
  order.receiptId = receiptId;
  order.updatedAt = at > order.updatedAt ? at : order.updatedAt;
}
