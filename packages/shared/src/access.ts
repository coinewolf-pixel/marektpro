/** Состояние оплаты MarketPro, которое касса узнаёт от сайта. `null` значит, что всё оплачено. */
export interface TillAccess {
  state: "soon" | "grace" | "closed";
  /** Конец оплаченного срока; пусто, если магазин закрыли раньше, чем касса узнала о сроке. */
  until: string;
  /** Когда доступ закроется без оплаты; null, если закрытие не включено. */
  closesAt: string | null;
  billNo: string | null;
  /** Когда касса узнала о закрытии. */
  closedAt?: string;
}

/** Закрытая касса дорабатывает открытую смену, но не дольше суток. */
const LAST_SHIFT_MS = 24 * 60 * 60 * 1000;

export function salesAllowed(access: TillAccess | null, now = Date.now()): boolean {
  if (access?.state !== "closed") return true;
  return now - Date.parse(access.closedAt ?? "") < LAST_SHIFT_MS;
}

/** Без интернета касса ничего не закрывает: только сайт знает, пришла ли оплата. */
export function closedAccess(known: TillAccess | null, now = Date.now()): TillAccess {
  return { until: known?.until ?? "", closesAt: known?.closesAt ?? null, billNo: known?.billNo ?? null, state: "closed", closedAt: (known?.state === "closed" && known.closedAt) || new Date(now).toISOString() };
}
