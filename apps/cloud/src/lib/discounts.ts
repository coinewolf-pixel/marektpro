import { applyDiscounts, cardByCode, DISCOUNT_TARGETS, discountProblem, findByTillCode, matchProductByBarcode, phoneKey, roundMoney, roundQuantity, TILL_GROUPS, type CustomerCard, type DiscountRule, type Discounts, type Role } from "@marketpro/shared";
import { overlayProduct } from "./chain";
import { customerDebts } from "./customer-debts";
import { prismaEnabled } from "./db-mode";
import { DomainError } from "./domain-error";
import { newId, nowIso } from "./ids";
import { addDays, dayOf, dayStartIso, isDay } from "./period";
import { mutateDb, readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import type { Customer, DatabaseShape, Product, QueueLine, Store, StoredDiscountRule } from "./types";

/** За сколько дней показываем, во что обошлась скидка. */
const STATS_DAYS = 30;
const TARGETS_MAX = 1000;
const CREDIT_MAX = 100_000_000;

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const wrong = (code: string, hy: string, ru: string) => new DomainError(code, 400, hy, ru);

const ruleOf = ({ storeId: _store, deletedAt: _deleted, updatedAt: _updated, ...rule }: StoredDiscountRule): DiscountRule => rule;
const cardOf = ({ id, name, phone, code, pct, wholesale, creditLimitAmd }: Customer): CustomerCard => ({ id, name, phone, code, pct, ...(wholesale ? { wholesale } : {}), ...(creditLimitAmd ? { creditLimitAmd } : {}) });

/** Меняется вместе с любым правилом или картой: касса скачивает список, только когда он новый. */
function versionOf(store: Pick<Store, "cashierDiscountMax" | "newCardPct"> | undefined, rules: { count: number; last: string }, cards: { count: number; last: string }, wholesale: string): string {
  return [store?.cashierDiscountMax ?? 0, store?.newCardPct ?? 0, rules.count, rules.last, cards.count, cards.last, wholesale].join("|");
}

const newest = (rows: Array<{ updatedAt: string }>) => ({ count: rows.length, last: rows.reduce((last, row) => (row.updatedAt > last ? row.updatedAt : last), "") });

/** Версия без чтения самих карт: касса спрашивает каждые 15 секунд, а карт могут быть тысячи. */
export async function discountsVersion(storeId: string): Promise<string> {
  if (!prismaEnabled()) {
    const db = await readDb({ store: storeId, discounts: true, products: "all" });
    return versionOf(db.stores.find((s) => s.id === storeId), newest(db.discountRules), newest(db.customers), JSON.stringify(wholesaleIn(db.products)));
  }
  const client = getPrismaClient();
  const where = { where: { storeId }, _count: { _all: true as const }, _max: { updatedAt: true as const } };
  const [store, rules, cards, [goods]] = await Promise.all([client.store.findUnique({ where: { id: storeId }, select: { cashierDiscountMax: true, newCardPct: true } }), client.discountRule.aggregate(where), client.customer.aggregate(where),
    client.$queryRaw<Array<{ hash: string | null }>>`
      SELECT md5(string_agg("id" || ':' || "wholesalePriceAmd" || ':' || "wholesaleFromQty", ',' ORDER BY "id")) AS "hash"
      FROM "Product" WHERE "storeId" = ${storeId} AND "isActive" AND "wholesalePriceAmd" > 0`,
  ]);
  const sum = (row: typeof rules) => ({ count: row._count._all, last: row._max.updatedAt?.toISOString() ?? "" });
  return versionOf(store ? { cashierDiscountMax: store.cashierDiscountMax, newCardPct: Number(store.newCardPct) } : undefined, sum(rules), sum(cards), goods?.hash ?? "");
}

/** Оптовые цены, которые действуют. */
const wholesaleIn = (products: readonly Product[]): NonNullable<Discounts["wholesale"]> =>
  Object.fromEntries(products.filter((p) => p.isActive && (p.wholesalePriceAmd ?? 0) > 0).map((p) => [p.id, [p.wholesalePriceAmd!, p.wholesaleFromQty ?? 0]]));

function discountsIn(db: DatabaseShape, storeId: string, wholesale: Discounts["wholesale"], version = ""): Discounts {
  const store = db.stores.find((s) => s.id === storeId);
  const today = dayOf(Date.now());
  return {
    // прошедшая акция кассе не нужна
    rules: db.discountRules.filter((r) => r.isActive && !r.deletedAt && (!r.to || r.to >= today)).map(ruleOf),
    customers: db.customers.filter((c) => c.isActive).map(cardOf),
    cashierMax: store?.cashierDiscountMax ?? 0,
    newCardPct: store?.newCardPct ?? 0,
    wholesale,
    version,
  };
}

/** Что нужно кассе. `known`: версия, которая у неё уже есть. */
export async function tillDiscounts(storeId: string, known?: string): Promise<Discounts | null> {
  // версию берём до данных: изменят что-то между двумя чтениями, и касса просто скачает список ещё раз
  const version = await discountsVersion(storeId);
  if (known === version) return null;
  if (!prismaEnabled()) {
    const db = await readDb({ store: storeId, discounts: true, products: "all" });
    return discountsIn(db, storeId, wholesaleIn(db.products), version);
  }
  const [db, goods] = await Promise.all([
    readDb({ store: storeId, discounts: true }),
    getPrismaClient().product.findMany({ where: { storeId, isActive: true, wholesalePriceAmd: { gt: 0 } }, select: { id: true, wholesalePriceAmd: true, wholesaleFromQty: true } }),
  ]);
  return discountsIn(db, storeId, Object.fromEntries(goods.map((p) => [p.id, [p.wholesalePriceAmd!, Number(p.wholesaleFromQty)]])), version);
}

/**
 * Строки чека с сайта: скидки по правилам и карте сервер считает сам, от браузера берёт только то, что поставил человек.
 */
export async function discountedLines(storeId: string, role: Role, lines: QueueLine[], customerId: string | null | undefined, branchId?: string | null): Promise<{ lines: QueueLine[]; customerId: string | null }> {
  const db = await readDb({ store: storeId, discounts: true, products: { ids: lines.map((line) => line.productId) } });
  const discounts = discountsIn(db, storeId, wholesaleIn(db.products));
  const card = discounts.customers.find((c) => c.id === customerId) ?? null;
  // у точки может быть своя розничная цена: с ней и сравниваем опт
  const goods = new Map(db.products.map((p) => [p.id, overlayProduct(db, p, branchId ?? "all")]));
  const applied = applyDiscounts(lines, { discounts, card, goods: (id) => goods.get(id), now: Date.now() });
  for (const line of applied) {
    const problem = discountProblem(line, goods.get(line.productId)?.adgCode ?? "", { cashier: role === "cashier", cashierMax: discounts.cashierMax });
    if (problem) throw new DomainError(problem, 400);
  }
  return { lines: applied, customerId: card?.id ?? null };
}

export interface RuleRow extends DiscountRule {
  /** Кому и сколько уступили за последние дни. */
  receipts: number;
  discountAmd: number;
}

export interface CustomerRow extends CustomerCard {
  note: string;
  receipts: number;
  totalAmd: number;
  lastAt: string | null;
  /** Сколько должен сейчас. */
  debtAmd: number;
}

export interface DiscountsPage {
  rules: RuleRow[];
  customers: CustomerRow[];
  cashierMax: number;
  newCardPct: number;
  /** Что уступили руками и по картам: эти скидки правилами не заданы. */
  other: Record<"manual" | "card", { receipts: number; discountAmd: number }>;
  days: number;
}

type ByRow = { by: string | null; receipts: number; discountAmd: number };
type CustomerStat = { id: string; receipts: number; totalAmd: number; lastAt: string | null };

async function stats(storeId: string): Promise<{ by: ByRow[]; customers: CustomerStat[] }> {
  const since = dayStartIso(addDays(dayOf(Date.now()), -STATS_DAYS + 1));
  if (!prismaEnabled()) {
    const { receipts } = await readDb({ store: storeId, sales: { page: { limit: Number.MAX_SAFE_INTEGER } } });
    const by = new Map<string | null, ByRow>();
    for (const r of receipts.filter((row) => row.type === "sale" && row.createdAt >= since)) {
      const seen = new Set<string | null>();
      for (const item of r.items.filter((i) => i.discountAmd > 0)) {
        const row = by.get(item.discountBy ?? null) ?? { by: item.discountBy ?? null, receipts: 0, discountAmd: 0 };
        by.set(row.by, { by: row.by, receipts: row.receipts + (seen.has(row.by) ? 0 : 1), discountAmd: row.discountAmd + item.discountAmd });
        seen.add(row.by);
      }
    }
    const people = new Map<string, CustomerStat>();
    for (const r of receipts.filter((row) => row.customerId)) {
      const row = people.get(r.customerId!) ?? { id: r.customerId!, receipts: 0, totalAmd: 0, lastAt: null };
      const sale = r.type === "sale";
      people.set(row.id, { id: row.id, receipts: row.receipts + (sale ? 1 : 0), totalAmd: row.totalAmd + (sale ? r.totalAmd : -r.totalAmd), lastAt: sale && r.createdAt > (row.lastAt ?? "") ? r.createdAt : row.lastAt });
    }
    return { by: [...by.values()], customers: [...people.values()] };
  }
  const client = getPrismaClient();
  const [by, customers] = await Promise.all([
    client.$queryRaw<ByRow[]>`
      SELECT i."discountBy" AS "by", COUNT(DISTINCT r."id")::int AS "receipts", SUM(i."discountAmd")::float8 AS "discountAmd"
      FROM "Receipt" r JOIN "ReceiptItem" i ON i."receiptId" = r."id"
      WHERE r."storeId" = ${storeId} AND r."type" = 'sale' AND r."createdAt" >= ${new Date(since)} AND i."discountAmd" > 0
      GROUP BY i."discountBy"`,
    client.$queryRaw<Array<Omit<CustomerStat, "lastAt"> & { lastAt: Date | null }>>`
      SELECT r."customerId" AS "id", (COUNT(*) FILTER (WHERE r."type" = 'sale'))::int AS "receipts",
        SUM(CASE WHEN r."type" = 'sale' THEN r."totalAmd" ELSE -r."totalAmd" END)::float8 AS "totalAmd", MAX(r."createdAt") FILTER (WHERE r."type" = 'sale') AS "lastAt"
      FROM "Receipt" r WHERE r."storeId" = ${storeId} AND r."customerId" IS NOT NULL
      GROUP BY r."customerId"`,
  ]);
  return { by, customers: customers.map((row) => ({ ...row, lastAt: row.lastAt?.toISOString() ?? null })) };
}

export async function discountsPage(storeId: string): Promise<DiscountsPage> {
  const [db, used, debts] = await Promise.all([readDb({ store: storeId, discounts: true }), stats(storeId), customerDebts(storeId)]);
  const store = db.stores.find((s) => s.id === storeId);
  const cost = (match: (by: string | null) => boolean) => {
    const rows = used.by.filter((row) => match(row.by));
    return { receipts: rows.reduce((n, row) => n + row.receipts, 0), discountAmd: roundMoney(rows.reduce((n, row) => n + row.discountAmd, 0)) };
  };
  const people = new Map(used.customers.map((row) => [row.id, row]));
  return {
    rules: db.discountRules.filter((r) => !r.deletedAt).sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name)).map((r) => ({ ...ruleOf(r), ...cost((by) => by === `rule:${r.id}`) })),
    customers: db.customers.filter((c) => c.isActive).sort((a, b) => a.name.localeCompare(b.name)).map((c) => {
      const row = people.get(c.id);
      return { ...cardOf(c), note: c.note, receipts: row?.receipts ?? 0, totalAmd: roundMoney(row?.totalAmd ?? 0), lastAt: row?.lastAt ?? null, debtAmd: debts[c.id] ?? 0 };
    }),
    cashierMax: store?.cashierDiscountMax ?? 0, newCardPct: store?.newCardPct ?? 0, days: STATS_DAYS,
    other: { manual: cost((by) => by === null || by === "manual"), card: cost((by) => by === "card") },
  };
}

function percent(value: unknown, least: number, most: number): number {
  const pct = roundMoney(Number(value));
  if (typeof value !== "number" || !Number.isFinite(value) || pct < least || pct > most) throw wrong("invalid_pct", `Տոկոսը՝ ${least}-ից ${most}`, `Процент: от ${least} до ${most}`);
  return pct;
}

const time = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw wrong("invalid_time", "Ստուգեք ժամը", "Проверьте время");
  return value;
};
const date = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (!isDay(value)) throw wrong("invalid_day", "Ստուգեք ամսաթիվը", "Проверьте дату");
  return value;
};

/** Разделы, на которые скидку дать можно. */
export const DISCOUNT_GROUPS = TILL_GROUPS.filter((group) => group.id !== "tobacco");

function cleanRule(db: DatabaseShape, input: Partial<DiscountRule>): Omit<DiscountRule, "id"> {
  const name = text(input.name, 60);
  if (!name) throw wrong("invalid_name", "Գրեք զեղչի անվանումը", "Напишите название скидки");
  const target = DISCOUNT_TARGETS.find((id) => id === input.target);
  if (!target) throw wrong("invalid_target", "Ընտրեք՝ ինչի վրա է զեղչը", "Выберите, на что скидка");
  const asked = [...new Set((Array.isArray(input.targetIds) ? input.targetIds : []).map((id) => text(id, 80)).filter(Boolean))].slice(0, TARGETS_MAX);
  const known: Record<typeof target, (id: string) => boolean> = {
    all: () => false,
    brand: () => true,
    group: (id) => DISCOUNT_GROUPS.some((group) => group.id === id),
    products: (id) => db.products.some((p) => p.id === id),
  };
  const targetIds = asked.filter(known[target]);
  if (target !== "all" && targetIds.length === 0) throw wrong("invalid_target", "Ընտրեք՝ ինչի վրա է զեղչը", "Выберите, на что скидка");
  const [from, to, timeFrom, timeTo] = [date(input.from), date(input.to), time(input.timeFrom), time(input.timeTo)];
  if (from && to && from > to) throw wrong("invalid_day", "Ստուգեք ամսաթիվը", "Проверьте дату");
  if (timeFrom && timeFrom === timeTo) throw wrong("invalid_time", "Ստուգեք ժամը", "Проверьте время");
  const minQty = roundQuantity(Number(input.minQty ?? 1));
  if (!(minQty > 0) || minQty > 10_000) throw wrong("invalid_qty", "Ստուգեք քանակը", "Проверьте количество");
  return {
    name, pct: percent(input.pct, 0.01, 99), target, targetIds, from, to, timeFrom, timeTo, minQty,
    days: [...new Set((Array.isArray(input.days) ? input.days : []).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))].sort(),
    cardOnly: Boolean(input.cardOnly), isActive: input.isActive !== false,
  };
}

export async function saveRule(storeId: string, input: Partial<DiscountRule>): Promise<void> {
  const ids = input.target === "products" && Array.isArray(input.targetIds) ? input.targetIds.map(String).slice(0, TARGETS_MAX) : [];
  await mutateDb({ store: storeId, discounts: true, products: { ids } }, (db) => {
    const rule = cleanRule(db, input);
    const known = input.id ? db.discountRules.find((r) => r.id === input.id && !r.deletedAt) : undefined;
    if (input.id && !known) throw new DomainError("not_found", 404);
    if (known) Object.assign(known, rule, { updatedAt: nowIso() });
    else db.discountRules.push({ ...rule, id: newId(), storeId, deletedAt: null, updatedAt: nowIso() });
  });
}

export async function deleteRule(storeId: string, id: string): Promise<void> {
  await mutateDb({ store: storeId, discounts: true }, (db) => {
    const rule = db.discountRules.find((r) => r.id === id && !r.deletedAt);
    if (!rule) throw new DomainError("not_found", 404);
    Object.assign(rule, { isActive: false, deletedAt: nowIso(), updatedAt: nowIso() });
  });
}

type CustomerInput = { id?: string; name?: string; phone?: string; code?: string; note?: string; pct?: number; wholesale?: boolean; creditLimitAmd?: number };

function twinOf(db: DatabaseShape, customer: Pick<Customer, "id" | "phone" | "code">): Customer | undefined {
  const live = db.customers.filter((c) => c.isActive && c.id !== customer.id);
  const phone = phoneKey(customer.phone);
  return live.find((c) => phone !== "" && phoneKey(c.phone) === phone) ?? (live.find((c) => c.id === cardByCode(live, customer.code)?.id) as Customer | undefined);
}

function putCustomer(db: DatabaseShape, storeId: string, input: CustomerInput, pct: number | undefined): Customer {
  const known = input.id ? db.customers.find((c) => c.id === input.id) : undefined;
  const next = { name: text(input.name, 120), phone: text(input.phone, 30), code: text(input.code, 60), note: text(input.note, 300) };
  if (!next.name) throw wrong("invalid_name", "Գրեք գնորդի անունը", "Напишите имя покупателя");
  if (!phoneKey(next.phone) && !next.code) throw wrong("invalid_card", "Գրեք հեռախոսը կամ քարտի համարը", "Напишите телефон или номер карты");
  const id = known?.id ?? input.id ?? newId();
  const twin = twinOf(db, { id, ...next });
  if (twin) throw new DomainError("card_taken", 409, `Այս հեռախոսը կամ քարտն արդեն ունի «${twin.name}»`, `Этот телефон или карта уже у покупателя «${twin.name}»`);
  if (known) return Object.assign(known, next, pct === undefined ? {} : { pct }, input.wholesale === undefined ? {} : { wholesale: Boolean(input.wholesale) }, input.creditLimitAmd === undefined ? {} : { creditLimitAmd: input.creditLimitAmd }, { isActive: true, updatedAt: nowIso() });
  const customer: Customer = { id, storeId, ...next, pct: pct ?? 0, wholesale: Boolean(input.wholesale), creditLimitAmd: input.creditLimitAmd ?? 0, isActive: true, createdAt: nowIso(), updatedAt: nowIso() };
  db.customers.push(customer);
  return customer;
}

/** Код покупателя и код товара кассир набирает в одной строке: одинаковых быть не должно. */
async function refuseProductCode(storeId: string, code: string): Promise<void> {
  if (!/^\d+$/.test(code)) return;
  const products = (await readDb({ store: storeId, products: "all" })).products.filter((p) => p.isActive);
  const product = findByTillCode(code, products)[0] ?? products.find((p) => p.sku === code) ?? matchProductByBarcode(code, products)?.product;
  if (product) throw new DomainError("code_taken", 409, `Այս կոդն արդեն ունի «${product.nameHy || product.nameRu}» ապրանքը`, `Этот код уже у товара «${product.nameRu || product.nameHy}»`);
}

export async function saveCustomer(storeId: string, input: CustomerInput): Promise<CustomerCard> {
  const pct = percent(input.pct, 0, 99);
  const limit = input.creditLimitAmd;
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 0 && limit <= CREDIT_MAX)) throw wrong("invalid_limit", "Ստուգեք պարտքի սահմանը", "Проверьте лимит долга");
  await refuseProductCode(storeId, text(input.code, 60));
  return mutateDb({ store: storeId, discounts: true }, (db) => {
    if (input.id && !db.customers.some((c) => c.id === input.id && c.isActive)) throw new DomainError("not_found", 404);
    return cardOf(putCustomer(db, storeId, input, pct));
  });
}

export async function deleteCustomer(storeId: string, id: string): Promise<void> {
  if ((await customerDebts(storeId))[id]) throw new DomainError("card_debt", 409, "Նախ փակեք այս գնորդի պարտքը", "Сначала закройте долг этого покупателя");
  await mutateDb({ store: storeId, discounts: true }, (db) => {
    const customer = db.customers.find((c) => c.id === id && c.isActive);
    if (!customer) throw new DomainError("not_found", 404);
    Object.assign(customer, { isActive: false, updatedAt: nowIso() });
  });
}

/** Карта, выданная на кассе: процент назначил владелец, кассир вписывает только человека. */
export async function issueCard(storeId: string, input: Pick<CustomerInput, "name" | "phone" | "code">): Promise<CustomerCard> {
  return mutateDb({ store: storeId, discounts: true }, (db) => {
    const pct = db.stores.find((s) => s.id === storeId)?.newCardPct ?? 0;
    if (pct <= 0) throw new DomainError("forbidden", 403);
    return cardOf(putCustomer(db, storeId, { name: input.name, phone: input.phone, code: input.code }, pct));
  });
}

/** Карта с кассы, которая работала без интернета. Если такой покупатель уже есть, вторая карта не заводится. */
export function applyCustomerEvent(db: DatabaseShape, storeId: string, payload: Record<string, unknown>): void {
  const id = text(payload.id, 64);
  const input = { id, name: text(payload.name, 120), phone: text(payload.phone, 30), code: text(payload.code, 60) };
  if (!id || !input.name || db.customers.some((c) => c.id === id) || twinOf(db, input)) return;
  putCustomer(db, storeId, input, db.stores.find((s) => s.id === storeId)?.newCardPct ?? 0);
}

export async function saveDiscountSettings(storeId: string, input: { cashierMax?: number; newCardPct?: number }): Promise<void> {
  const cashierMax = input.cashierMax === undefined ? undefined : Math.round(percent(input.cashierMax, 0, 100));
  const newCardPct = input.newCardPct === undefined ? undefined : percent(input.newCardPct, 0, 99);
  await mutateDb({ store: storeId }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) throw new DomainError("not_found", 404);
    if (cashierMax !== undefined) store.cashierDiscountMax = cashierMax;
    if (newCardPct !== undefined) store.newCardPct = newCardPct;
  });
}

/** Фирмы магазина для выбора в правиле. */
export const brandsOf = (products: readonly Pick<Product, "brand">[]): string[] => [...new Set(products.map((p) => p.brand.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
