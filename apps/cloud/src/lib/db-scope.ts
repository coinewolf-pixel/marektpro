import type { DatabaseShape, DeliveryKind, Store } from "./types";

/**
 * Какая часть базы нужна операции. Раньше каждый запрос читал всё: все магазины, товары и чеки сразу,
 * и чем больше магазинов, тем медленнее работал каждый. Теперь операция называет свой магазин и нужные строки,
 * а остальное остаётся в базе.
 *
 * Таблица, которую операция не попросила, недоступна: обращение к ней бросает ошибку, а не показывает пустой список.
 */
export interface DbScope {
  /** Магазин: он сам, его точки, кассы, сотрудники, подписка и счета. */
  store?: string;
  organization?: string;
  /** Чей это магазин, если известны только почта, телефон, токен кассы или номер счёта. Можно вместе с `store`. */
  who?: Partial<Record<WhoKey, string>>;
  /** Список всех магазинов без товаров и чеков: админка и счета. */
  everyone?: boolean;
  products?: "all" | ProductPick;
  sales?: SalesPick;
  /** Складские движения. Пустой объект: операция только добавляет новые. */
  moves?: { batches?: string[]; all?: boolean; /** Не раньше этого времени. */ since?: string };
  /** Приходы по накладным. Пустой объект: операция только добавляет новые. */
  deliveries?: { ids?: string[]; latest?: { limit: number; kind?: DeliveryKind; from?: string; branchId?: string } };
  /** Карточки поставщиков, оплаты им и связи строк счёта с товарами: их немного, читаем все. */
  suppliers?: boolean;
  /** Расходы и строки выписки банка: их сотни, читаем все. */
  money?: boolean;
  /** Правила скидок и карты покупателей: читаем все. */
  discounts?: boolean;
  /** Партии, за сроком которых ещё следим. Пустой объект: операция только добавляет новые. */
  batches?: true | { deliveries?: string[] };
  recipes?: true;
  /** Заказы с авансами. `true`: открытые и закрытые недавно. Авансы смен приходят и вместе с `sales`. */
  orders?: true | { ids: string[]; advances?: string[] };
  /** Все авансы и оплаты долгов магазина. */
  advances?: true;
  /** Записи журнала действий за этот срок. Дописать новую можно и без этого. */
  actions?: { from: string; to: string };
  /** События касс. */
  events?: { keys?: string[]; perTill?: boolean; latest?: boolean; problems?: boolean };
  queues?: boolean;
  catalog?: "all" | { barcodes: string[] };
  otp?: { email: string };
  /** Согласия только добавляются. */
  consents?: boolean;
}

export type WhoKey = "email" | "phone" | "tin" | "googleId" | "userId" | "token" | "billNo";

export interface ProductPick {
  ids?: string[];
  skus?: string[];
  barcodes?: string[];
  /** Весовые товары: их узнают по PLU внутри штрихкода весов. */
  weighed?: boolean;
  /** Товары с этими кодами на кассе. */
  tillCodes?: string[];
  /** Изменённые не раньше этого времени. */
  updatedFrom?: string;
  /** Где-то закончились или ниже минимума. */
  low?: boolean;
}

export interface SalesPick {
  /** Чеки по номерам (и товары из них, если нужны `products`). */
  receipts?: string[];
  receiptKeys?: string[];
  /** Чеки по номеру в ՀԴՄ, без строк: не записан ли уже этот чек с другой кассы. */
  fiscal?: Array<{ crn: string; rseq: number }>;
  /** Чеки не раньше этого времени, без строк (товаров в чеке). */
  since?: string;
  /** Чеки не раньше этого времени вместе со строками: что продали, пока считали склад. */
  soldSince?: string;
  /** Последние чеки со строками: журнал чеков листают, а не читают целиком. */
  page?: { limit: number; before?: string; branchId?: string; terminalId?: string };
  /** Смены без их чеков. */
  shifts?: string[];
  /** Последние смены. */
  shiftPage?: { limit: number; branchId?: string; terminalId?: string };
  /** Смены вместе с чеками (без строк) и внесениями: чтобы посчитать кассу. */
  closing?: string[];
  openShifts?: boolean;
  /** Открытые смены вместе с чеками и внесениями. */
  closingOpen?: boolean;
  cashOps?: string[];
}

type Heavy = "products" | "branchStock" | "shifts" | "receipts" | "cashOps" | "stockMoves" | "deliveries" | "suppliers" | "supplierPayments" | "supplierItems" | "expenses" | "moneyLines" | "taxQuarters" | "discountRules" | "customers" | "productBatches" | "recipes" | "orders" | "advances" | "syncEvents" | "queues" | "masterCatalog" | "emailOtps" | "consents";

/** Таблицы, которых нет в запросе операции. */
export function absentTables(scope: DbScope): Set<Heavy> {
  const absent = new Set<Heavy>();
  const need = (asked: unknown, ...tables: Heavy[]) => {
    if (!asked) for (const table of tables) absent.add(table);
  };
  need(scope.products, "products", "branchStock");
  need(scope.sales, "shifts", "receipts", "cashOps");
  need(scope.moves, "stockMoves");
  need(scope.deliveries, "deliveries");
  need(scope.suppliers, "suppliers", "supplierPayments", "supplierItems");
  need(scope.money, "expenses", "moneyLines", "taxQuarters");
  need(scope.discounts, "discountRules", "customers");
  need(scope.batches, "productBatches");
  need(scope.recipes, "recipes");
  need(scope.orders, "orders");
  need(scope.orders || scope.sales || scope.advances, "advances");
  need(scope.events, "syncEvents");
  need(scope.queues, "queues");
  need(scope.catalog, "masterCatalog");
  need(scope.otp, "emailOtps");
  need(scope.consents, "consents");
  return absent;
}

/** База глазами операции: к незапрошенной таблице обратиться нельзя. */
export function guarded(db: DatabaseShape, scope: DbScope): DatabaseShape {
  const absent = absentTables(scope) as Set<string>;
  if (absent.size === 0) return db;
  const check = (key: string | symbol) => {
    if (typeof key === "string" && absent.has(key)) throw new Error(`db_scope: операция не запросила таблицу «${key}»`);
  };
  return new Proxy(db, {
    get(target, key) {
      check(key);
      return Reflect.get(target, key);
    },
    set(target, key, value) {
      check(key);
      return Reflect.set(target, key, value);
    },
  });
}

/** Закрытый заказ столько дней ещё виден в кабинете и на кассе. */
export const ORDER_SHOWN_MS = 30 * 86_400_000;

const WHO_FINDERS: Record<WhoKey, (db: DatabaseShape, value: string) => string | undefined> = {
  email: (db, v) => db.users.find((u) => u.email === v)?.organizationId,
  phone: (db, v) => db.users.find((u) => u.phone === v)?.organizationId,
  tin: (db, v) => db.organizations.find((o) => o.tin === v)?.id,
  googleId: (db, v) => db.users.find((u) => u.googleId === v)?.organizationId,
  userId: (db, v) => db.users.find((u) => u.id === v)?.organizationId,
  token: (db, v) => db.stores.find((s) => s.syncToken === v)?.organizationId,
  billNo: (db, v) => db.invoices.find((i) => i.billNo === v)?.organizationId,
};

/**
 * Тот же отбор для базы в памяти: тесты видят ровно столько же, сколько операция увидит в настоящей базе,
 * и забытая таблица или строка находится тестом, а не магазином.
 */
export function pickRows(db: DatabaseShape, scope: DbScope): DatabaseShape {
  const orgs = new Set<string>();
  if (scope.organization) orgs.add(scope.organization);
  if (scope.store) {
    const store = db.stores.find((s) => s.id === scope.store);
    if (store) orgs.add(store.organizationId);
  }
  for (const [key, value] of Object.entries(scope.who ?? {})) {
    const org = value ? WHO_FINDERS[key as WhoKey](db, value) : undefined;
    if (org) orgs.add(org);
  }
  const inOrg = (org: string) => Boolean(scope.everyone) || orgs.has(org);
  const stores = db.stores.filter((s) => inOrg(s.organizationId));
  const storeIds = new Set(stores.map((s: Store) => s.id));
  const own = (row: { storeId: string }) => row.storeId === scope.store;
  const has = (list: string[] | undefined, value: string) => Boolean(list?.includes(value));

  const sales = scope.sales;
  const shifts = sales
    ? db.shifts.filter((s) => own(s) && (has(sales.shifts, s.id) || has(sales.closing, s.id) || ((sales.openShifts || sales.closingOpen) && !s.closedAt)))
    : [];
  const atPlace = (row: { branchId: string; terminalId: string }, place: { branchId?: string; terminalId?: string }) =>
    (!place.branchId || row.branchId === place.branchId) && (!place.terminalId || row.terminalId === place.terminalId);
  if (sales?.shiftPage) {
    const known = new Set(shifts.map((s) => s.id));
    const recent = db.shifts.filter((s) => own(s) && atPlace(s, sales.shiftPage!)).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    shifts.push(...recent.slice(0, sales.shiftPage.limit).filter((s) => !known.has(s.id)));
  }
  const counted = new Set(shifts.filter((s) => has(sales?.closing, s.id) || (sales?.closingOpen && !s.closedAt)).map((s) => s.id));
  const page = sales?.page;
  const listed = new Set(
    page
      ? db.receipts
          .filter((r) => own(r) && atPlace(r, page) && (!page.before || r.createdAt <= page.before))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, page.limit)
          .map((r) => r.id)
      : []
  );
  const receipts = sales
    ? db.receipts.filter((r) => own(r) && (listed.has(r.id) || has(sales.receipts, r.id) || has(sales.receiptKeys, r.idempotencyKey) || sales.fiscal?.some((f) => f.crn === r.hdmCrn && f.rseq === r.hdmRseq) || counted.has(r.shiftId) || (sales.since !== undefined && r.createdAt >= sales.since) || (sales.soldSince !== undefined && r.createdAt >= sales.soldSince)))
        .map((r) => (listed.has(r.id) || has(sales.receipts, r.id) || has(sales.receiptKeys, r.idempotencyKey) || (sales.soldSince !== undefined && r.createdAt >= sales.soldSince) ? r : { ...r, items: [] }))
    : [];

  const asked = scope.orders;
  const orders = !asked ? [] : db.orders.filter((o) => own(o) && (asked === true ? o.status === "open" || o.updatedAt >= new Date(Date.now() - ORDER_SHOWN_MS).toISOString() : asked.ids.includes(o.id)));
  const orderIds = new Set(asked === true ? orders.map((o) => o.id) : asked?.ids);
  const advances = db.advances.filter((a) => own(a) && (Boolean(scope.advances) || counted.has(a.shiftId) || Boolean(a.orderId && orderIds.has(a.orderId)) || (asked !== true && has(asked?.advances, a.id)) || Boolean(sales?.fiscal?.some((f) => f.crn === a.hdmCrn && f.rseq === a.hdmRseq))));

  const pick = scope.products;
  const sold = new Set(receipts.filter((r) => has(sales?.receipts, r.id)).flatMap((r) => r.items.map((i) => i.productId)));
  const low = pick && pick !== "all" && pick.low ? new Set(db.branchStock.filter((b) => b.stockQty <= b.minStockQty).map((b) => b.productId)) : null;
  const products = !pick
    ? []
    : db.products.filter(
        (p) =>
          own(p) &&
          (pick === "all" ||
            sold.has(p.id) ||
            has(pick.ids, p.id) ||
            has(pick.skus, p.sku) ||
            p.barcodes.some((code) => has(pick.barcodes, code)) ||
            (pick.weighed && Boolean(p.weightPlu)) ||
            (Boolean(p.tillCode) && has(pick.tillCodes, p.tillCode!)) ||
            (pick.updatedFrom !== undefined && p.updatedAt >= pick.updatedFrom) ||
            Boolean(low?.has(p.id)))
      );
  const productIds = new Set(products.map((p) => p.id));

  const events = scope.events
    ? db.syncEvents.filter((e) => own(e) && (has(scope.events!.keys, e.idempotencyKey) || (scope.events!.problems && e.eventType === "TILL_PROBLEM")))
    : [];
  if (scope.events?.perTill || scope.events?.latest) {
    const newest = new Map<string, DatabaseShape["syncEvents"][number]>();
    for (const e of db.syncEvents.filter(own)) {
      const key = `${e.branchId}:${e.terminalId}`;
      if ((newest.get(key)?.receivedAt ?? "") <= e.receivedAt) newest.set(key, e);
    }
    for (const e of newest.values()) if (!events.includes(e)) events.push(e);
  }

  return {
    ...db,
    organizations: db.organizations.filter((o) => inOrg(o.id)),
    stores,
    branches: db.branches.filter((b) => storeIds.has(b.storeId)),
    terminals: db.terminals.filter((t) => storeIds.has(t.storeId)),
    users: db.users.filter((u) => inOrg(u.organizationId)),
    subscriptions: db.subscriptions.filter((s) => inOrg(s.organizationId)),
    invoices: db.invoices.filter((i) => inOrg(i.organizationId)),
    products,
    branchStock: db.branchStock.filter((b) => productIds.has(b.productId)),
    shifts,
    receipts,
    cashOps: sales ? db.cashOps.filter((c) => own(c) && (counted.has(c.shiftId) || has(sales.cashOps, c.id))) : [],
    queues: scope.queues ? db.queues.filter(own) : [],
    stockMoves: scope.moves
      ? db.stockMoves.filter((m) => own(m) && (scope.moves!.all || (scope.moves!.since !== undefined && m.createdAt >= scope.moves!.since) || scope.moves!.batches?.some((batch) => m.id.startsWith(`${batch}:`))))
      : [],
    deliveries: pickDeliveries(db, scope),
    suppliers: scope.suppliers ? db.suppliers.filter(own) : [],
    supplierPayments: scope.suppliers ? db.supplierPayments.filter(own) : [],
    supplierItems: scope.suppliers ? db.supplierItems.filter(own) : [],
    expenses: scope.money ? db.expenses.filter(own) : [],
    moneyLines: scope.money ? db.moneyLines.filter(own) : [],
    taxQuarters: scope.money ? db.taxQuarters.filter(own) : [],
    discountRules: scope.discounts ? db.discountRules.filter(own) : [],
    customers: scope.discounts ? db.customers.filter(own) : [],
    recipes: scope.recipes ? db.recipes.filter(own) : [],
    orders,
    advances,
    productBatches: db.productBatches.filter((b) => own(b) && !b.closedAt && (scope.batches === true || Boolean(b.deliveryId && has(scope.batches?.deliveries, b.deliveryId)))),
    actions: scope.actions ? db.actions.filter((a) => own(a) && a.at >= scope.actions!.from && a.at < scope.actions!.to) : [],
    syncEvents: events,
    consents: [],
    emailOtps: scope.otp ? db.emailOtps.filter((row) => row.email === scope.otp!.email) : [],
    masterCatalog: !scope.catalog ? [] : scope.catalog === "all" ? db.masterCatalog : db.masterCatalog.filter((item) => has((scope.catalog as { barcodes: string[] }).barcodes, item.barcode)),
  };
}

function pickDeliveries(db: DatabaseShape, scope: DbScope): DatabaseShape["deliveries"] {
  const { ids, latest } = scope.deliveries ?? {};
  const own = db.deliveries.filter((d) => d.storeId === scope.store);
  const recent = latest
    ? own
        .filter((d) => (!latest.branchId || d.branchId === latest.branchId) && (!latest.kind || d.kind === latest.kind) && (!latest.from || d.createdAt >= latest.from))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, latest.limit)
    : [];
  return own.filter((d) => ids?.includes(d.id) || recent.includes(d));
}
