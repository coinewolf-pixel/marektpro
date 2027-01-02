import { lineMoney, roundMoney, sumMoney } from "./money.js";

/** Заказ покупателя: торт к субботе, хлеб на свадьбу. Товар уходит со склада, когда заказ выдают. */
export type OrderStatus = "open" | "done" | "canceled";

export interface OrderLine {
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  qty: number;
  unitPriceAmd: number;
  discountPct: number;
}

/** Чек «Կանխավճար», который ещё не вернули. */
export interface OrderAdvance {
  receiptId: string;
  crn: string;
  rseq: number;
  cashAmd: number;
  cardAmd: number;
  at: string;
}

export interface ShopOrder {
  id: string;
  customerId: string | null;
  name: string;
  phone: string;
  /** ГГГГ-ММ-ДД. */
  dueOn: string;
  /** ЧЧ:ММ или пусто. */
  dueTime: string;
  /** Надпись на торте, начинка, адрес. */
  note: string;
  lines: OrderLine[];
  totalAmd: number;
  status: OrderStatus;
  /** Чек, которым заказ выдали. */
  receiptId: string | null;
  advances: OrderAdvance[];
  author: string;
  createdAt: string;
  updatedAt: string;
}

/** Что касса получает из кабинета. `enabled: false`: магазину заказы не нужны, кнопки на кассе нет. */
export interface TillOrders {
  enabled: boolean;
  version: string;
  list: ShopOrder[];
  /** Сколько должны покупатели: номер карты и сумма. Меньше нуля: они заплатили вперёд. */
  debts: Record<string, number>;
}
export const NO_ORDERS: TillOrders = { enabled: false, version: "", list: [], debts: {} };

const ORDER_LINES_MAX = 100;
const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : NaN);

export const orderPaid = (order: Pick<ShopOrder, "advances">): number => sumMoney(order.advances.map((a) => roundMoney(a.cashAmd + a.cardAmd)));
export const orderTotal = (lines: readonly OrderLine[]): number => sumMoney(lines.map((l) => lineMoney(l.qty, l.unitPriceAmd, l.discountPct).totalAmd));

export type OrderDraft = Pick<ShopOrder, "name" | "phone" | "dueOn" | "dueTime" | "note" | "lines"> & { id?: string; customerId?: string | null };

/** Один и тот же разбор на кассе и на сайте. Ошибка: короткий код, слова подбирает экран. */
export function cleanOrder(draft: OrderDraft): Omit<OrderDraft, "id"> & { totalAmd: number; customerId: string | null } {
  const lines = (Array.isArray(draft.lines) ? draft.lines : []).slice(0, ORDER_LINES_MAX).map((l): OrderLine => ({
    productId: String(l?.productId ?? ""), nameHy: clean(l?.nameHy, 200), nameRu: clean(l?.nameRu, 200), unit: clean(l?.unit, 20), qty: finite(l?.qty), unitPriceAmd: finite(l?.unitPriceAmd), discountPct: finite(l?.discountPct ?? 0),
  }));
  if (lines.length === 0 || lines.some((l) => !l.productId || !(l.qty > 0) || !(l.unitPriceAmd >= 0) || !(l.discountPct >= 0 && l.discountPct <= 100))) throw new Error("ORDER_LINES");
  const name = clean(draft.name, 120);
  if (!name) throw new Error("ORDER_NAME");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.dueOn) || Number.isNaN(Date.parse(`${draft.dueOn}T00:00:00Z`))) throw new Error("ORDER_DAY");
  const dueTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.dueTime) ? draft.dueTime : "";
  return { customerId: draft.customerId || null, name, phone: clean(draft.phone, 30), dueOn: draft.dueOn, dueTime, note: String(draft.note ?? "").trim().slice(0, 500), lines, totalAmd: orderTotal(lines) };
}

/** Ближайшие сверху. */
export const byDue = (a: ShopOrder, b: ShopOrder): number => `${a.dueOn} ${a.dueTime || "99"}`.localeCompare(`${b.dueOn} ${b.dueTime || "99"}`) || a.createdAt.localeCompare(b.createdAt);
