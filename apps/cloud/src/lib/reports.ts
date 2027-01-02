import { Prisma } from "@prisma/client";
import { roundMoney, roundQty, sumMoney, tillName } from "@marketpro/shared";
import { prismaEnabled } from "./db-mode";
import { dayOf, periodBounds, type Period } from "./period";
import { readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import type { StockMoveType } from "./types";

/**
 * Отчёты за период. Магазин продаёт тысячи строк в месяц, поэтому складывает их база,
 * а сюда приходят уже готовые суммы: по товару, по дню и кассе, по складскому движению.
 */

/** Продано или возвращено одного товара одним кассиром. */
interface SaleFact {
  productId: string;
  productName: string;
  adgCode: string;
  dep: number;
  unit: string;
  cashierId: string;
  type: "sale" | "return";
  qty: number;
  totalAmd: number;
  discountAmd: number;
  /** Закупочная стоимость строк, у которых цена закупки известна, и их выручка. */
  costAmd: number;
  costedAmd: number;
}

interface DayFact {
  day: string;
  branchId: string;
  terminalId: string;
  type: "sale" | "return";
  receipts: number;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  idramAmd: number;
  prepaidAmd: number;
  creditAmd: number;
  firstRseq: number | null;
  lastRseq: number | null;
}

/** Сколько товара пришло или ушло; `after`: уже после конца периода. */
interface StockFact {
  productId: string;
  kind: StockMoveType | "cancel";
  after: boolean;
  qty: number;
  /** Пересчёты без остатка «до»: у них разница неизвестна. */
  unknown: number;
}

type Where = { storeId: string; branchId: string | null };

export interface DayRow {
  day: string;
  till: string;
  branch: string;
  receipts: number;
  firstRseq: number | null;
  lastRseq: number | null;
  salesAmd: number;
  returnsAmd: number;
  /** За вычетом возвратов. */
  cashAmd: number;
  cardAmd: number;
  idramAmd: number;
  /** Закрыто авансом: эти деньги получили раньше. */
  prepaidAmd: number;
  /** Отпущено в долг: эти деньги получат позже. */
  creditAmd: number;
  netAmd: number;
}

export interface GoodsRow {
  productId: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  brand: string;
  adgCode: string;
  dep: number;
  unit: string;
  soldQty: number;
  returnedQty: number;
  discountAmd: number;
  netAmd: number;
  costAmd: number | null;
  profitAmd: number | null;
}

export interface CashierRow {
  cashierId: string;
  name: string;
  salesAmd: number;
  returnsAmd: number;
  discountAmd: number;
  netAmd: number;
}

export interface SalesReport {
  period: Period;
  totals: {
    receipts: number;
    salesAmd: number;
    returnsAmd: number;
    netAmd: number;
    discountAmd: number;
    cashAmd: number;
    cardAmd: number;
    idramAmd: number;
    prepaidAmd: number;
    /** Авансы, принятые за период, за вычетом возвращённых. В выручку они войдут, когда заказ выдадут. */
    advancesAmd: number;
    creditAmd: number;
    /** Сколько покупатели заплатили за взятое в долг. */
    debtPaidAmd: number;
    costAmd: number | null;
    profitAmd: number | null;
    /** Выручка товаров, у которых нет закупочной цены: прибыль по ним неизвестна. */
    noCostAmd: number | null;
  };
  days: DayRow[];
  cashiers: CashierRow[];
  goods: GoodsRow[];
}

export interface StockRow {
  productId: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  brand: string;
  adgCode: string;
  unit: string;
  openingQty: number;
  receivedQty: number;
  sentBackQty: number;
  returnedQty: number;
  soldQty: number;
  writtenOffQty: number;
  /** Перемещения между филиалами: плюс пришло, минус ушло. */
  movedQty: number;
  /** Своё производство: плюс это приготовили, минус это ушло на другое. */
  madeQty: number;
  /** Излишек или недостача по пересчётам. */
  countedQty: number;
  closingQty: number;
  salePriceAmd: number;
  costPriceAmd: number | null;
  closingSaleAmd: number;
  closingCostAmd: number | null;
  /** Был пересчёт, у которого остаток «до» не записан: начальный остаток примерный. */
  approx: boolean;
}

export interface SupplierRow {
  supplier: string;
  deliveries: number;
  totalAmd: number;
}

export interface PurchaseRow {
  id: string;
  createdAt: string;
  invoiceDate: string | null;
  number: string;
  supplier: string;
  branch: string;
  positions: number;
  totalAmd: number;
}

const inBranch = ({ branchId }: Where, row: { branchId: string }) => !branchId || row.branchId === branchId;

/** Все строки базы в памяти: только для тестов и локального запуска без PostgreSQL. */
async function memoryRows(where: Where) {
  const db = await readDb({ store: where.storeId, products: "all", sales: { page: { limit: Number.MAX_SAFE_INTEGER }, shiftPage: { limit: Number.MAX_SAFE_INTEGER } }, moves: { all: true } });
  return {
    receipts: db.receipts.filter((r) => inBranch(where, r)),
    moves: db.stockMoves.filter((m) => inBranch(where, m)),
    cashier: new Map(db.shifts.map((s) => [s.id, s.cashierId])),
    cost: new Map(db.products.map((p) => [p.id, p.costPriceAmd])),
  };
}

function addUp<T extends object>(rows: T[], keys: Array<keyof T>, numbers: Array<keyof T>): T[] {
  const found = new Map<string, T>();
  for (const row of rows) {
    const key = keys.map((k) => String(row[k])).join("\u0000");
    const same = found.get(key);
    if (!same) found.set(key, { ...row });
    else for (const n of numbers) (same[n] as number) = (same[n] as number) + (row[n] as number);
  }
  return [...found.values()];
}

async function saleFacts(where: Where, fromIso: string, toIso: string): Promise<SaleFact[]> {
  if (!prismaEnabled()) {
    const { receipts, cashier, cost } = await memoryRows(where);
    const rows = receipts
      .filter((r) => r.createdAt >= fromIso && r.createdAt < toIso)
      .flatMap((r) =>
        r.items.map((i): SaleFact => {
          const price = i.costPriceAmd ?? cost.get(i.productId) ?? null;
          return {
            productId: i.productId, productName: i.productName, adgCode: i.adgCode, dep: i.dep, unit: i.unit,
            cashierId: cashier.get(r.shiftId) ?? "", type: r.type, qty: i.qty, totalAmd: i.lineTotalAmd, discountAmd: i.discountAmd,
            costAmd: price === null ? 0 : i.qty * price, costedAmd: price === null ? 0 : i.lineTotalAmd,
          };
        })
      );
    return addUp(rows, ["productId", "adgCode", "dep", "cashierId", "type"], ["qty", "totalAmd", "discountAmd", "costAmd", "costedAmd"]);
  }
  return getPrismaClient().$queryRaw<SaleFact[]>`
    SELECT i."productId", MAX(i."productName") AS "productName", i."adgCode", i."dep", MAX(i."unit") AS "unit",
      COALESCE(s."cashierId", '') AS "cashierId", r."type"::text AS "type",
      SUM(i."qty")::float8 AS "qty", SUM(i."lineTotalAmd")::float8 AS "totalAmd", SUM(i."discountAmd")::float8 AS "discountAmd",
      COALESCE(SUM(i."qty" * COALESCE(i."costPriceAmd", p."costPriceAmd")), 0)::float8 AS "costAmd",
      COALESCE(SUM(i."lineTotalAmd") FILTER (WHERE COALESCE(i."costPriceAmd", p."costPriceAmd") IS NOT NULL), 0)::float8 AS "costedAmd"
    FROM "Receipt" r
    JOIN "ReceiptItem" i ON i."receiptId" = r."id"
    LEFT JOIN "Shift" s ON s."id" = r."shiftId"
    LEFT JOIN "Product" p ON p."id" = i."productId" AND p."storeId" = r."storeId"
    WHERE r."storeId" = ${where.storeId} AND r."createdAt" >= ${new Date(fromIso)} AND r."createdAt" < ${new Date(toIso)}
      ${where.branchId ? Prisma.sql`AND r."branchId" = ${where.branchId}` : Prisma.empty}
    GROUP BY i."productId", i."adgCode", i."dep", COALESCE(s."cashierId", ''), r."type"`;
}

async function dayFacts(where: Where, fromIso: string, toIso: string): Promise<DayFact[]> {
  if (!prismaEnabled()) {
    const { receipts } = await memoryRows(where);
    const found = new Map<string, DayFact>();
    for (const r of receipts) {
      if (r.createdAt < fromIso || r.createdAt >= toIso) continue;
      const day = dayOf(r.createdAt);
      const key = `${day}:${r.terminalId}:${r.type}`;
      const row = found.get(key) ?? { day, branchId: r.branchId, terminalId: r.terminalId, type: r.type, receipts: 0, totalAmd: 0, cashAmd: 0, cardAmd: 0, idramAmd: 0, prepaidAmd: 0, creditAmd: 0, firstRseq: null, lastRseq: null };
      row.receipts += 1;
      row.totalAmd += r.totalAmd;
      row.cashAmd += r.cashAmd;
      row.cardAmd += r.cardAmd;
      row.idramAmd += r.idramAmd;
      row.prepaidAmd += r.prepaidAmd ?? 0;
      row.creditAmd += r.creditAmd ?? 0;
      if (r.hdmRseq !== null) {
        row.firstRseq = Math.min(row.firstRseq ?? r.hdmRseq, r.hdmRseq);
        row.lastRseq = Math.max(row.lastRseq ?? r.hdmRseq, r.hdmRseq);
      }
      found.set(key, row);
    }
    return [...found.values()];
  }
  return getPrismaClient().$queryRaw<DayFact[]>`
    SELECT to_char(r."createdAt" + interval '4 hours', 'YYYY-MM-DD') AS "day", r."branchId", r."terminalId", r."type"::text AS "type",
      COUNT(*)::int AS "receipts", SUM(r."totalAmd")::float8 AS "totalAmd", SUM(r."cashAmd")::float8 AS "cashAmd",
      SUM(r."cardAmd")::float8 AS "cardAmd", SUM(r."idramAmd")::float8 AS "idramAmd", SUM(r."prepaidAmd")::float8 AS "prepaidAmd", SUM(r."creditAmd")::float8 AS "creditAmd", MIN(r."hdmRseq") AS "firstRseq", MAX(r."hdmRseq") AS "lastRseq"
    FROM "Receipt" r
    WHERE r."storeId" = ${where.storeId} AND r."createdAt" >= ${new Date(fromIso)} AND r."createdAt" < ${new Date(toIso)}
      ${where.branchId ? Prisma.sql`AND r."branchId" = ${where.branchId}` : Prisma.empty}
    GROUP BY 1, r."branchId", r."terminalId", r."type"`;
}

/** Деньги без продажи за период, за вычетом возвращённых: авансы за заказы и оплата долгов. */
async function advanceSum(where: Where, fromIso: string, toIso: string): Promise<{ advancesAmd: number; debtPaidAmd: number }> {
  if (!prismaEnabled()) {
    const { advances } = await readDb({ store: where.storeId, advances: true });
    const sum = (order: boolean) => sumMoney(advances.filter((a) => inBranch(where, a) && a.createdAt >= fromIso && a.createdAt < toIso && Boolean(a.orderId) === order).map((a) => (a.returnOf === null ? 1 : -1) * (a.cashAmd + a.cardAmd)));
    return { advancesAmd: sum(true), debtPaidAmd: sum(false) };
  }
  const rows = await getPrismaClient().$queryRaw<Array<{ order: boolean; sum: number }>>`
    SELECT a."orderId" IS NOT NULL AS "order", SUM((a."cashAmd" + a."cardAmd") * CASE WHEN a."returnOf" IS NULL THEN 1 ELSE -1 END)::float8 AS "sum"
    FROM "Advance" a
    WHERE a."storeId" = ${where.storeId} AND a."createdAt" >= ${new Date(fromIso)} AND a."createdAt" < ${new Date(toIso)}
      ${where.branchId ? Prisma.sql`AND a."branchId" = ${where.branchId}` : Prisma.empty}
    GROUP BY 1`;
  const sum = (order: boolean) => rows.find((row) => row.order === order)?.sum ?? 0;
  return { advancesAmd: sum(true), debtPaidAmd: sum(false) };
}

/** Всё, что двигало склад с начала периода и до сегодняшнего дня: остаток на конец периода считается назад от нынешнего. */
async function stockFacts(where: Where, fromIso: string, toIso: string): Promise<StockFact[]> {
  if (!prismaEnabled()) {
    const { receipts, moves } = await memoryRows(where);
    const rows: StockFact[] = [
      ...receipts.filter((r) => r.createdAt >= fromIso).flatMap((r) => r.items.map((i): StockFact => ({ productId: i.productId, kind: r.type, after: r.createdAt >= toIso, qty: i.qty, unknown: 0 }))),
      ...moves
        .filter((m) => m.createdAt >= fromIso)
        .map((m): StockFact => {
          const blind = m.type === "inventory" && m.beforeQty == null;
          return { productId: m.productId, kind: m.type === "writeoff" && m.id.includes(":cancel:") ? "cancel" : m.type, after: m.createdAt >= toIso, qty: blind ? 0 : m.type === "inventory" ? m.qty - m.beforeQty! : m.qty, unknown: blind ? 1 : 0 };
        }),
    ];
    return addUp(rows, ["productId", "kind", "after"], ["qty", "unknown"]);
  }
  const client = getPrismaClient();
  const from = new Date(fromIso);
  const to = new Date(toIso);
  const [sold, moved] = await Promise.all([
    client.$queryRaw<StockFact[]>`
      SELECT i."productId", r."type"::text AS "kind", r."createdAt" >= ${to} AS "after", SUM(i."qty")::float8 AS "qty", 0 AS "unknown"
      FROM "Receipt" r JOIN "ReceiptItem" i ON i."receiptId" = r."id"
      WHERE r."storeId" = ${where.storeId} AND r."createdAt" >= ${from} ${where.branchId ? Prisma.sql`AND r."branchId" = ${where.branchId}` : Prisma.empty}
      GROUP BY i."productId", r."type", 3`,
    client.$queryRaw<StockFact[]>`
      SELECT m."productId", CASE WHEN m."type"::text = 'writeoff' AND m."id" LIKE '%:cancel:%' THEN 'cancel' ELSE m."type"::text END AS "kind", m."createdAt" >= ${to} AS "after",
        COALESCE(SUM(CASE WHEN m."type" = 'inventory' THEN m."qty" - m."beforeQty" ELSE m."qty" END), 0)::float8 AS "qty",
        (COUNT(*) FILTER (WHERE m."type" = 'inventory' AND m."beforeQty" IS NULL))::int AS "unknown"
      FROM "StockMove" m
      WHERE m."storeId" = ${where.storeId} AND m."createdAt" >= ${from} ${where.branchId ? Prisma.sql`AND m."branchId" = ${where.branchId}` : Prisma.empty}
      GROUP BY m."productId", 2, 3`,
  ]);
  return [...sold, ...moved];
}

/** Филиал из фильтра: «all» и пусто значит все, чужой номер не подходит. */
async function placeOf(storeId: string, branchId?: string | null) {
  const db = await readDb({ store: storeId });
  const branch = branchId && branchId !== "all" ? db.branches.find((b) => b.id === branchId || b.publicId === branchId) : undefined;
  return { where: { storeId, branchId: branchId && branchId !== "all" ? (branch?.id ?? "-") : null }, db };
}

export async function salesReport(storeId: string, period: Period, branchId?: string | null, locale: "hy" | "ru" = "hy"): Promise<SalesReport> {
  const { where, db } = await placeOf(storeId, branchId);
  const { fromIso, toIso } = periodBounds(period);
  const [sales, dayRows, taken] = await Promise.all([saleFacts(where, fromIso, toIso), dayFacts(where, fromIso, toIso), advanceSum(where, fromIso, toIso)]);
  const { products } = await readDb({ store: storeId, products: { ids: [...new Set(sales.map((s) => s.productId))] } });
  const cards = new Map(products.map((p) => [p.id, p]));

  const goods = new Map<string, GoodsRow & { costedAmd: number }>();
  const cashiers = new Map<string, CashierRow>();
  let [costAmd, costedAmd, discountAmd, linesAmd] = [0, 0, 0, 0];
  for (const fact of sales) {
    const sign = fact.type === "sale" ? 1 : -1;
    const card = cards.get(fact.productId);
    // код и отдел берём из чека: в карточке их могли потом исправить
    const key = `${fact.productId}:${fact.adgCode}:${fact.dep}`;
    const row = goods.get(key) ?? {
      productId: fact.productId, sku: card?.sku ?? "", nameHy: card?.nameHy ?? fact.productName, nameRu: card?.nameRu || fact.productName, brand: card?.brand ?? "",
      adgCode: fact.adgCode, dep: fact.dep, unit: fact.unit, soldQty: 0, returnedQty: 0, discountAmd: 0, netAmd: 0, costAmd: 0, profitAmd: 0, costedAmd: 0,
    };
    if (fact.type === "sale") row.soldQty += fact.qty;
    else row.returnedQty += fact.qty;
    row.discountAmd += sign * fact.discountAmd;
    row.netAmd += sign * fact.totalAmd;
    row.costAmd = row.costAmd! + sign * fact.costAmd;
    row.costedAmd += sign * fact.costedAmd;
    goods.set(key, row);
    const person = cashiers.get(fact.cashierId) ?? { cashierId: fact.cashierId, name: db.users.find((u) => u.id === fact.cashierId)?.name ?? "", salesAmd: 0, returnsAmd: 0, discountAmd: 0, netAmd: 0 };
    if (fact.type === "sale") person.salesAmd += fact.totalAmd;
    else person.returnsAmd += fact.totalAmd;
    person.discountAmd += sign * fact.discountAmd;
    person.netAmd += sign * fact.totalAmd;
    cashiers.set(fact.cashierId, person);
    costAmd += sign * fact.costAmd;
    costedAmd += sign * fact.costedAmd;
    discountAmd += sign * fact.discountAmd;
    linesAmd += sign * fact.totalAmd;
  }

  const days = new Map<string, DayRow>();
  for (const fact of dayRows) {
    const key = `${fact.day}:${fact.terminalId}`;
    const till = db.terminals.find((t) => t.id === fact.terminalId);
    const row = days.get(key) ?? {
      day: fact.day, till: till ? tillName(till.name, locale) : "", branch: db.branches.find((b) => b.id === fact.branchId)?.name ?? "", receipts: 0,
      firstRseq: null, lastRseq: null, salesAmd: 0, returnsAmd: 0, cashAmd: 0, cardAmd: 0, idramAmd: 0, prepaidAmd: 0, creditAmd: 0, netAmd: 0,
    };
    const sign = fact.type === "sale" ? 1 : -1;
    row.receipts += fact.receipts;
    if (fact.firstRseq !== null) row.firstRseq = Math.min(row.firstRseq ?? fact.firstRseq, fact.firstRseq);
    if (fact.lastRseq !== null) row.lastRseq = Math.max(row.lastRseq ?? fact.lastRseq, fact.lastRseq);
    if (fact.type === "sale") row.salesAmd += fact.totalAmd;
    else row.returnsAmd += fact.totalAmd;
    row.cashAmd += sign * fact.cashAmd;
    row.cardAmd += sign * fact.cardAmd;
    row.idramAmd += sign * fact.idramAmd;
    row.prepaidAmd += sign * fact.prepaidAmd;
    row.creditAmd += sign * fact.creditAmd;
    row.netAmd += sign * fact.totalAmd;
    days.set(key, row);
  }
  const money = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k.endsWith("Amd") && typeof v === "number" ? roundMoney(v) : k.endsWith("Qty") ? roundQty(v as number) : v])) as T;
  const dayList = [...days.values()].map(money).sort((a, b) => b.day.localeCompare(a.day) || a.till.localeCompare(b.till));
  const sum = (key: "salesAmd" | "returnsAmd" | "cashAmd" | "cardAmd" | "idramAmd" | "prepaidAmd" | "creditAmd" | "netAmd") => sumMoney(dayList.map((d) => d[key]));
  return {
    period,
    totals: money({
      receipts: dayList.reduce((n, d) => n + d.receipts, 0),
      salesAmd: sum("salesAmd"), returnsAmd: sum("returnsAmd"), netAmd: sum("netAmd"), discountAmd,
      cashAmd: sum("cashAmd"), cardAmd: sum("cardAmd"), idramAmd: sum("idramAmd"), prepaidAmd: sum("prepaidAmd"), creditAmd: sum("creditAmd"), ...taken,
      costAmd, profitAmd: costedAmd - costAmd, noCostAmd: linesAmd - costedAmd,
    }),
    days: dayList,
    cashiers: [...cashiers.values()].map(money).sort((a, b) => b.netAmd - a.netAmd),
    goods: [...goods.values()]
      .map(({ costedAmd: costed, ...row }) => {
        // часть строк без закупочной цены: прибыль по товару была бы неправдой
        const full = Math.abs(costed - row.netAmd) < 0.005;
        return money({ ...row, costAmd: full ? row.costAmd : null, profitAmd: full ? row.netAmd - row.costAmd! : null });
      })
      .sort((a, b) => b.netAmd - a.netAmd),
  };
}

const EFFECT: Record<StockFact["kind"], 1 | -1> = { receive: 1, return: 1, transfer_in: 1, inventory: 1, sale: -1, writeoff: -1, transfer_out: -1, supplier_return: -1, cancel: -1, produce_in: 1, produce_out: -1 };

export async function stockReport(storeId: string, period: Period, branchId?: string | null): Promise<StockRow[]> {
  const { where } = await placeOf(storeId, branchId);
  const { fromIso, toIso } = periodBounds(period);
  const [facts, db] = await Promise.all([stockFacts(where, fromIso, toIso), readDb({ store: storeId, products: "all" })]);
  const byProduct = new Map<string, StockFact[]>();
  for (const fact of facts) byProduct.set(fact.productId, [...(byProduct.get(fact.productId) ?? []), fact]);
  const stock = new Map<string, number>();
  const prices = new Map<string, number | null>();
  for (const row of db.branchStock) {
    if (where.branchId && row.branchId !== where.branchId) continue;
    stock.set(row.productId, (stock.get(row.productId) ?? 0) + row.stockQty);
    if (where.branchId) prices.set(row.productId, row.salePriceAmd);
  }
  // удалённый товар остаётся в отчёте, пока у него есть остаток или движение
  const shown = db.products.filter((p) => p.isActive || byProduct.has(p.id) || (stock.get(p.id) ?? 0) !== 0);
  return shown.map((product): StockRow => {
      const own = byProduct.get(product.id) ?? [];
      const inside = (...kinds: StockFact["kind"][]) => own.filter((f) => !f.after && kinds.includes(f.kind)).reduce((sum, f) => sum + f.qty, 0);
      const now = stock.get(product.id) ?? 0;
      const closing = roundQty(now - own.filter((f) => f.after).reduce((sum, f) => sum + EFFECT[f.kind] * f.qty, 0));
      const opening = roundQty(closing - own.filter((f) => !f.after).reduce((sum, f) => sum + EFFECT[f.kind] * f.qty, 0));
      const salePriceAmd = prices.get(product.id) ?? product.salePriceAmd;
      return {
        productId: product.id, sku: product.sku, nameHy: product.nameHy, nameRu: product.nameRu || product.nameHy, brand: product.brand, adgCode: product.adgCode, unit: product.unit,
        openingQty: opening,
        receivedQty: roundQty(inside("receive") - inside("cancel")),
        sentBackQty: roundQty(inside("supplier_return")),
        returnedQty: roundQty(inside("return")),
        soldQty: roundQty(inside("sale")),
        writtenOffQty: roundQty(inside("writeoff")),
        movedQty: roundQty(inside("transfer_in") - inside("transfer_out")),
        madeQty: roundQty(inside("produce_in") - inside("produce_out")),
        countedQty: roundQty(inside("inventory")),
        closingQty: closing,
        salePriceAmd,
        costPriceAmd: product.costPriceAmd,
        closingSaleAmd: roundMoney(Math.max(0, closing) * salePriceAmd),
        closingCostAmd: product.costPriceAmd === null ? null : roundMoney(Math.max(0, closing) * product.costPriceAmd),
        approx: own.some((f) => f.unknown > 0),
      };
  });
}

const PURCHASES_SHOWN = 5000;

export async function purchasesReport(storeId: string, period: Period, branchId?: string | null): Promise<{ suppliers: SupplierRow[]; deliveries: PurchaseRow[] }> {
  const { where, db } = await placeOf(storeId, branchId);
  const { fromIso, toIso } = periodBounds(period);
  const { deliveries } = await readDb({ store: storeId, deliveries: { latest: { limit: PURCHASES_SHOWN, kind: "receive", from: fromIso, ...(where.branchId ? { branchId: where.branchId } : {}) } } });
  const live = deliveries.filter((d) => d.createdAt < toIso && !d.canceledAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const suppliers = new Map<string, SupplierRow>();
  for (const d of live) {
    const row = suppliers.get(d.supplier) ?? { supplier: d.supplier, deliveries: 0, totalAmd: 0 };
    row.deliveries += 1;
    row.totalAmd = roundMoney(row.totalAmd + d.totalAmd);
    suppliers.set(d.supplier, row);
  }
  return {
    suppliers: [...suppliers.values()].sort((a, b) => b.totalAmd - a.totalAmd),
    deliveries: live.map(({ id, createdAt, invoiceDate, number, supplier, positions, totalAmd, branchId: at }) => ({
      id, createdAt, invoiceDate, number, supplier, positions, totalAmd, branch: db.branches.find((b) => b.id === at)?.name ?? "",
    })),
  };
}

/** Без права видеть закупку эти числа не уходят с сервера. */
export function hideCosts(report: SalesReport): SalesReport {
  return {
    ...report,
    totals: { ...report.totals, costAmd: null, profitAmd: null, noCostAmd: null },
    goods: report.goods.map((row) => ({ ...row, costAmd: null, profitAmd: null })),
  };
}

export function hideStockCosts(rows: StockRow[]): StockRow[] {
  return rows.map((row) => ({ ...row, costPriceAmd: null, closingCostAmd: null }));
}
