import { AsyncLocalStorage } from "node:async_hooks";
import { roundMoney } from "@marketpro/shared";
import type { ActionChange, ActionField, ActionKind } from "./action-kinds";
import { absentTables, type DbScope } from "./db-scope";
import { newId, nowIso } from "./ids";
import type { ActionLog, DatabaseShape } from "./types";

/**
 * Журнал действий. Кто работает, известно из сессии, а что изменилось, видно по самим данным до и после операции:
 * новая операция попадает в журнал сама, забыть её нельзя.
 */
export interface Actor {
  id: string;
  name: string;
}

interface Context {
  actor: Actor | null;
  /** Операция пишет журнал сама: так разбирают события касс, у каждого свой человек и своё время. */
  manual?: boolean;
}

const context = new AsyncLocalStorage<Context>();

/** До конца запроса всё, что изменится, записывается на этого человека. */
export function actAs(actor: Actor): void {
  context.enterWith({ actor });
}

export const withoutJournal = <T>(fn: () => T): T => context.run({ actor: context.getStore()?.actor ?? null, manual: true }, fn);

const PRODUCT_FIELDS = ["salePriceAmd", "costPriceAmd", "wholesalePriceAmd", "wholesaleFromQty", "nameHy", "nameRu", "adgCode", "dep", "unit", "brand", "barcodes", "weightPlu"] as const satisfies readonly ActionField[];
const STORE_FIELDS = ["name", "address", "taxRegime", "defaultDep", "cashierDiscountMax", "newCardPct"] as const satisfies readonly ActionField[];
const BRANCH_FIELDS = ["name", "address", "phone", "hdmHost", "hdmPort", "hdmCrn", "useExtPOS"] as const satisfies readonly ActionField[];

const RULE_FIELDS = ["pct", "name", "isActive"] as const satisfies readonly ActionField[];
const CARD_FIELDS = ["pct", "wholesale", "creditLimitAmd", "name", "phone", "code"] as const satisfies readonly ActionField[];

/** Столько новых товаров за раз это уже загрузка списка: одной строкой. */
const BULK = 20;

type Value = ActionChange["from"];
type Row = Record<string, unknown>;

const plain = (value: unknown): Value => (Array.isArray(value) ? value.join(", ") : value === undefined || value === "" ? null : (value as Value));
const pick = (row: object, fields: readonly string[]): Record<string, Value> => Object.fromEntries(fields.map((f) => [f, plain((row as Row)[f])]));
const changesOf = (before: Record<string, Value>, after: Record<string, Value>): ActionChange[] =>
  Object.keys(after).flatMap((field) => (before[field] === after[field] ? [] : [{ field: field as ActionField, from: before[field] ?? null, to: after[field] ?? null }]));

function snapshot(db: DatabaseShape, has: (table: string) => boolean) {
  const ids = (rows: Array<{ id: string; canceledAt?: string | null }>) => new Map(rows.map((r) => [r.id, r.canceledAt ?? null]));
  return {
    products: new Map(has("products") ? db.products.map((p) => [p.id, { active: p.isActive, fields: pick(p, PRODUCT_FIELDS) }]) : []),
    prices: new Map(has("branchStock") ? db.branchStock.map((b) => [`${b.branchId}:${b.productId}`, b.salePriceAmd]) : []),
    users: new Map(db.users.map((u) => [u.id, { role: u.role, name: u.name, storeId: u.storeId, pin: u.pinHash, password: u.passwordHash }])),
    stores: new Map(db.stores.map((s) => [s.id, pick(s, STORE_FIELDS)])),
    branches: new Map(db.branches.map((b) => [b.id, pick(b, BRANCH_FIELDS)])),
    rules: new Map(has("discountRules") ? db.discountRules.map((r) => [r.id, { gone: Boolean(r.deletedAt), at: r.updatedAt, fields: pick(r, RULE_FIELDS) }]) : []),
    cards: new Map(has("customers") ? db.customers.map((c) => [c.id, { gone: !c.isActive, at: c.updatedAt, fields: pick(c, CARD_FIELDS) }]) : []),
    moves: new Set(has("stockMoves") ? db.stockMoves.map((m) => m.id) : []),
    deliveries: has("deliveries") ? ids(db.deliveries) : new Map<string, string | null>(),
    expenses: has("expenses") ? ids(db.expenses) : new Map<string, string | null>(),
    payments: has("supplierPayments") ? ids(db.supplierPayments) : new Map<string, string | null>(),
  };
}

interface Note {
  actor: Actor | null;
  at?: string;
  branchId?: string | null;
  /** Имя кассы, если человека она не назвала. */
  till?: string;
}

/** Выполняет изменение и дописывает в журнал всё, что после него стало другим. */
export function journaled<T>(db: DatabaseShape, scope: DbScope | null, note: Note, change: () => T): T {
  const absent = scope ? (absentTables(scope) as Set<string>) : new Set<string>();
  const has = (table: string) => !absent.has(table);
  const before = snapshot(db, has);
  const result = change();
  const rows: Array<Pick<ActionLog, "storeId" | "kind" | "title"> & Partial<ActionLog>> = [];
  const add = (storeId: string, kind: ActionKind, title: string, changes: ActionChange[] = [], more: Partial<ActionLog> = {}) => rows.push({ storeId, kind, title, changes, ...more });

  const received = has("deliveries") && db.deliveries.some((d) => d.kind === "receive" && !before.deliveries.has(d.id));
  const baked = has("deliveries") && db.deliveries.some((d) => d.kind === "production" && !before.deliveries.has(d.id));
  const fresh: typeof db.products = [];
  for (const product of has("products") ? db.products : []) {
    const old = before.products.get(product.id);
    const title = product.nameHy || product.nameRu;
    const more = { titleRu: product.nameRu };
    if (!old) {
      fresh.push(product);
      continue;
    }
    if (old.active && !product.isActive) {
      add(product.storeId, "product_delete", title, [{ field: "salePriceAmd", from: old.fields.salePriceAmd!, to: null }], more);
      continue;
    }
    // закупочную цену меняют приход и производство: она записана в самом документе
    const changes = changesOf(old.fields, pick(product, PRODUCT_FIELDS)).filter((c) => !((received || baked) && c.field === "costPriceAmd"));
    if (!old.active && product.isActive) add(product.storeId, "product_new", title, [{ field: "salePriceAmd", from: null, to: product.salePriceAmd }], more);
    else if (changes.length > 0) add(product.storeId, changes.some((c) => c.field === "salePriceAmd" || c.field === "wholesalePriceAmd") ? "price" : "product_edit", title, changes, more);
  }
  const byStore = new Map<string, typeof fresh>();
  for (const product of fresh) byStore.set(product.storeId, [...(byStore.get(product.storeId) ?? []), product]);
  for (const [storeId, list] of byStore) {
    if (list.length > BULK) add(storeId, "product_new", "", [], { qty: list.length });
    else for (const product of list) add(storeId, "product_new", product.nameHy || product.nameRu, [{ field: "salePriceAmd", from: null, to: product.salePriceAmd }], { titleRu: product.nameRu });
  }
  if (has("branchStock")) {
    const cards = new Map(db.products.map((p) => [p.id, p]));
    for (const row of db.branchStock) {
      const key = `${row.branchId}:${row.productId}`;
      const product = cards.get(row.productId);
      const old = before.prices.get(key);
      const own = product && before.products.get(product.id);
      if (!product || !own || old === undefined || old === row.salePriceAmd) continue;
      // цену карточки и точки меняют вместе: это одно действие
      if (row.salePriceAmd === product.salePriceAmd && own.fields.salePriceAmd !== product.salePriceAmd) continue;
      const from = old ?? (own.fields.salePriceAmd as number);
      const to = row.salePriceAmd ?? product.salePriceAmd;
      if (from !== to) add(product.storeId, "price", product.nameHy || product.nameRu, [{ field: "salePriceAmd", from, to }], { branchId: row.branchId, titleRu: product.nameRu });
    }
  }

  const freshStore = (storeId: string) => !before.stores.has(storeId);
  for (const user of db.users) {
    const old = before.users.get(user.id);
    if (freshStore(user.storeId)) continue;
    if (!old) {
      add(user.storeId, "staff_new", user.name, [{ field: "role", from: null, to: user.role }]);
      continue;
    }
    if (old.role !== user.role) add(user.storeId, "staff_role", user.name, [{ field: "role", from: old.role, to: user.role }]);
    if (old.pin !== user.pinHash) add(user.storeId, "staff_secret", user.name, [{ field: "pin", from: null, to: null }]);
    if (old.password !== user.passwordHash) add(user.storeId, "staff_secret", user.name, [{ field: "password", from: null, to: null }]);
  }
  const people = new Set(db.users.map((u) => u.id));
  for (const [id, old] of before.users) if (!people.has(id) && db.stores.some((s) => s.id === old.storeId)) add(old.storeId, "staff_remove", old.name, [{ field: "role", from: old.role, to: null }]);

  const storeChanges = new Map<string, ActionChange[]>();
  for (const store of db.stores) {
    const old = before.stores.get(store.id);
    const changes = old ? changesOf(old, pick(store, STORE_FIELDS)) : [];
    if (changes.length > 0) {
      storeChanges.set(store.id, changes);
      add(store.id, "settings", store.name, changes);
    }
  }
  for (const branch of db.branches) {
    if (freshStore(branch.storeId)) continue;
    const old = before.branches.get(branch.id);
    // адрес магазина и главной точки меняют вместе
    const same = new Set((storeChanges.get(branch.storeId) ?? []).map((c) => `${c.field}:${c.to}`));
    const changes = changesOf(old ?? {}, pick(branch, BRANCH_FIELDS)).filter((c) => !same.has(`${c.field}:${c.to}`) && (old || c.field === "name"));
    if (changes.length > 0) add(branch.storeId, "settings", branch.name, changes, { branchId: branch.id });
  }

  const listed = (kind: "rule" | "card", rows: Array<{ id: string; storeId: string; name: string; pct: number; updatedAt: string }>, old: typeof before.rules, gone: (row: never) => boolean, fields: readonly string[]) => {
    for (const row of rows) {
      const was = old.get(row.id);
      const pct = (from: number | null, to: number | null): ActionChange[] => [{ field: "pct", from, to }];
      if (!was || (was.gone && !gone(row as never))) add(row.storeId, `${kind}_new`, row.name, pct(null, row.pct));
      else if (!was.gone && gone(row as never)) add(row.storeId, `${kind}_delete`, row.name, pct(row.pct, null));
      else if (was.at !== row.updatedAt) add(row.storeId, `${kind}_edit`, row.name, changesOf(was.fields, pick(row, fields)));
    }
  };
  if (has("discountRules")) listed("rule", db.discountRules, before.rules, (r: { deletedAt: string | null }) => r.deletedAt !== null, RULE_FIELDS);
  if (has("customers")) listed("card", db.customers, before.cards, (c: { isActive: boolean }) => !c.isActive, CARD_FIELDS);

  if (has("stockMoves")) {
    const names = has("products") ? new Map(db.products.map((p) => [p.id, p])) : new Map<string, (typeof db.products)[number]>();
    for (const move of db.stockMoves) {
      if (move.type !== "writeoff" || before.moves.has(move.id)) continue;
      const product = names.get(move.productId);
      const cost = move.costPriceAmd ?? product?.costPriceAmd ?? null;
      add(move.storeId, "writeoff", product?.nameHy || product?.nameRu || "", [], {
        titleRu: product?.nameRu ?? "", branchId: move.branchId, qty: move.qty, unit: product?.unit ?? "", note: move.note ?? "", amountAmd: cost === null ? null : roundMoney(move.qty * cost),
      });
    }
  }
  const canceled = (list: Array<{ id: string; storeId: string; canceledAt: string | null }>, old: Map<string, string | null>, title: (row: never) => string, amount: (row: never) => number) => {
    for (const row of list) if (row.canceledAt && old.get(row.id) === null) add(row.storeId, "doc_cancel", title(row as never), [], { amountAmd: amount(row as never) });
  };
  if (has("deliveries")) canceled(db.deliveries, before.deliveries, (d: { supplier: string; number: string }) => [d.supplier, d.number].filter(Boolean).join(", "), (d: { totalAmd: number }) => d.totalAmd);
  if (has("expenses")) canceled(db.expenses, before.expenses, (e: { note: string; kind: string }) => e.note || `mon.${e.kind}`, (e: { amountAmd: number }) => e.amountAmd);
  if (has("supplierPayments")) canceled(db.supplierPayments, before.payments, (p: { supplierKey: string }) => p.supplierKey, (p: { amountAmd: number }) => p.amountAmd);

  for (const row of rows) {
    db.actions.push({
      id: newId(), branchId: note.branchId ?? null, at: note.at ?? nowIso(), who: note.actor?.name.slice(0, 120) ?? "", whoId: note.actor?.id ?? null, till: note.till ?? "",
      titleRu: "", changes: [], qty: 1, unit: "", note: "", amountAmd: null, ...row,
    });
  }
  return result;
}

/** Обычная операция кабинета. Человека запоминаем сразу: само изменение выполнится позже, в транзакции. */
export function journaledChange<T>(scope: DbScope | null, change: (db: DatabaseShape) => T): (db: DatabaseShape) => T {
  const now = context.getStore();
  return now?.manual ? change : (db) => journaled(db, scope, { actor: now?.actor ?? null }, () => change(db));
}
