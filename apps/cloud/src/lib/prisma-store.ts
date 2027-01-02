/**
 * Real PostgreSQL persistence via Prisma. Production never falls back to a JSON file.
 */
import type { Advance, Recipe, StoredOrder, ActionLog, Expense, MoneyLine, StoredDiscountRule, TaxQuarter } from "./types";
import { Prisma, type PrismaClient } from "@prisma/client";
import { ensureChainShape } from "./chain";
import { guarded, ORDER_SHOWN_MS, type DbScope } from "./db-scope";
import { prismaEnabled } from "./db-mode";
import { isLocale } from "./i18n";
import { newId } from "./ids";
import { normalizeDatabase, seedTariffPlans } from "./normalize";
import { getPrismaClient } from "./prisma-client";
import {
  emptyDatabase,
  type AccessRows,
  type BranchStock,
  type DatabaseShape,
  type MasterCatalogItem,
  type Product,
  type Store,
  type TaxRegime,
  type Terminal,
} from "./types";

export { prismaEnabled };

export async function getPrisma() {
  if (!prismaEnabled()) return null;
  return getPrismaClient();
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

function isoReq(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function numOrNull(value: Prisma.Decimal | number | string | null | undefined): number | null {
  return value == null ? null : Number(value);
}

function num(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value == null) return 0;
  return Number(value);
}

function jsonObj(value: Prisma.JsonValue | null | undefined): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

type Tx = Prisma.TransactionClient | PrismaClient;

/** Общая база товаров большая и меняется редко: перечитываем её, только когда в ней что-то изменилось. */
let catalogCache: { version: string; rows: MasterCatalogItem[] } | null = null;

const catalogRow = (row: Prisma.MasterCatalogItemGetPayload<object>): MasterCatalogItem => ({
  id: row.id,
  barcode: row.barcode ?? "",
  nameHy: row.nameHy,
  nameRu: row.nameRu,
  unit: row.unit,
  atgCode: row.atgCode,
  category: row.category,
  categoryHy: row.categoryHy || row.category,
  categoryRu: row.categoryRu || row.category,
  industry: row.industry || "grocery",
  defaultQuickTile: Boolean(row.defaultQuickTile),
  brand: row.brand,
  updatedAt: isoReq(row.updatedAt),
});

/** Меняется при любом добавлении, правке или удалении в общей базе. */
export async function catalogStamp(client: Tx = getPrismaClient()): Promise<string> {
  const stamp = await client.masterCatalogItem.aggregate({ _count: true, _max: { updatedAt: true } });
  return `${stamp._count}:${stamp._max.updatedAt?.toISOString() ?? ""}`;
}

async function loadMasterCatalog(client: Tx): Promise<MasterCatalogItem[]> {
  const version = await catalogStamp(client);
  if (catalogCache?.version !== version) {
    catalogCache = { version, rows: (await client.masterCatalogItem.findMany()).map(catalogRow) };
  }
  return catalogCache.rows;
}

async function loadCatalogByBarcodes(client: Tx, barcodes: string[]): Promise<MasterCatalogItem[]> {
  return (await byParts(barcodes, (part) => client.masterCatalogItem.findMany({ where: { barcode: { in: part } } }))).map(catalogRow);
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Магазины, к которым относится запрос: найденные по почте, токену кассы или номеру счёта. */
async function resolveOrganizations(client: Tx, scope: DbScope): Promise<string[]> {
  const found = new Set<string>();
  const add = (row: { organizationId: string } | null) => row && found.add(row.organizationId);
  if (scope.organization) found.add(scope.organization);
  const select = { organizationId: true } as const;
  const { email, phone, tin, googleId, userId, token, billNo } = scope.who ?? {};
  if (scope.store) add(await client.store.findUnique({ where: { id: scope.store }, select }));
  if (email) add(await client.user.findUnique({ where: { email }, select }));
  if (phone) add(await client.user.findUnique({ where: { phone }, select }));
  if (googleId) add(await client.user.findUnique({ where: { googleId }, select }));
  if (userId) add(await client.user.findUnique({ where: { id: userId }, select }));
  if (token) add(await client.store.findUnique({ where: { syncToken: token }, select }));
  if (billNo) add(await client.billingPayment.findUnique({ where: { billNo }, select }));
  if (tin) {
    const org = await client.organization.findUnique({ where: { tin }, select: { id: true } });
    if (org) found.add(org.id);
  }
  return [...found].sort();
}

const NO_ROWS = Promise.resolve([] as never[]);
/** Больше значений в одном запросе Postgres не примет, а список складской операции бывает длинным. */
const IN_LIMIT = 5000;

async function byParts<T>(values: string[], load: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const parts: T[][] = [];
  for (let i = 0; i < values.length; i += IN_LIMIT) parts.push(await load(values.slice(i, i + IN_LIMIT)));
  return parts.flat();
}

async function loadSales(client: Tx, scope: DbScope) {
  const pick = scope.sales;
  const storeId = scope.store ?? "";
  if (!pick) return { shifts: [], receipts: [], receiptItems: [], cashOps: [], counted: [] };
  const wanted = [...new Set([...(pick.shifts ?? []), ...(pick.closing ?? [])])];
  const shifts =
    wanted.length > 0 || pick.openShifts || pick.closingOpen
      ? await client.shift.findMany({
          where: { storeId, OR: [...(wanted.length ? [{ id: { in: wanted } }] : []), ...(pick.openShifts || pick.closingOpen ? [{ closedAt: null }] : [])] },
        })
      : [];
  if (pick.shiftPage) {
    const { limit, branchId, terminalId } = pick.shiftPage;
    const known = new Set(shifts.map((s) => s.id));
    const recent = await client.shift.findMany({ where: { storeId, ...(branchId ? { branchId } : {}), ...(terminalId ? { terminalId } : {}) }, orderBy: { openedAt: "desc" }, take: limit });
    shifts.push(...recent.filter((s) => !known.has(s.id)));
  }
  const counted = shifts.filter((s) => pick.closing?.includes(s.id) || (pick.closingOpen && !s.closedAt)).map((s) => s.id);
  const or: Prisma.ReceiptWhereInput[] = [];
  if (pick.receipts?.length) or.push({ id: { in: pick.receipts } });
  if (pick.receiptKeys?.length) or.push({ idempotencyKey: { in: pick.receiptKeys } });
  if (pick.fiscal?.length) or.push({ hdmRseq: { in: pick.fiscal.map((f) => f.rseq) }, hdmCrn: { in: [...new Set(pick.fiscal.map((f) => f.crn))] } });
  if (counted.length) or.push({ shiftId: { in: counted } });
  if (pick.since !== undefined) or.push({ createdAt: { gte: new Date(pick.since) } });
  if (pick.soldSince !== undefined) or.push({ createdAt: { gte: new Date(pick.soldSince) } });
  const receipts = or.length ? await client.receipt.findMany({ where: { storeId, OR: or } }) : [];
  const listed = new Set<string>();
  if (pick.soldSince !== undefined) for (const row of receipts) if (row.createdAt.toISOString() >= pick.soldSince) listed.add(row.id);
  if (pick.page) {
    const { limit, before, branchId, terminalId } = pick.page;
    const known = new Set(receipts.map((r) => r.id));
    const page = await client.receipt.findMany({
      where: { storeId, ...(branchId ? { branchId } : {}), ...(terminalId ? { terminalId } : {}), ...(before ? { createdAt: { lte: new Date(before) } } : {}) },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    for (const row of page) listed.add(row.id);
    receipts.push(...page.filter((r) => !known.has(r.id)));
  }
  // строки нужны только у чеков, названных по номеру: из них делают возврат и восстанавливают остаток
  const named = receipts.filter((r) => listed.has(r.id) || pick.receipts?.includes(r.id) || pick.receiptKeys?.includes(r.idempotencyKey)).map((r) => r.id);
  const receiptItems = await byParts(named, (part) => client.receiptItem.findMany({ where: { receiptId: { in: part } } }));
  const opsOr: Prisma.CashOpWhereInput[] = [];
  if (counted.length) opsOr.push({ shiftId: { in: counted } });
  if (pick.cashOps?.length) opsOr.push({ id: { in: pick.cashOps } });
  const cashOps = opsOr.length ? await client.cashOp.findMany({ where: { storeId, OR: opsOr } }) : [];
  return { shifts, receipts, receiptItems, cashOps, counted };
}

/** Заказы и их авансы; авансы смен нужны и там, где считают кассу. */
async function loadOrders(client: Tx, scope: DbScope, counted: string[]) {
  const storeId = scope.store ?? "";
  const asked = scope.orders;
  const orders = !asked
    ? []
    : await client.customerOrder.findMany({ where: { storeId, ...(asked === true ? { OR: [{ status: "open" }, { updatedAt: { gte: new Date(Date.now() - ORDER_SHOWN_MS) } }] } : { id: { in: asked.ids } }) } });
  const or: Prisma.AdvanceWhereInput[] = scope.advances ? [{}] : [];
  const orderIds = asked === true ? orders.map((row) => row.id) : (asked?.ids ?? []);
  const fiscal = scope.sales?.fiscal ?? [];
  if (orderIds.length) or.push({ orderId: { in: orderIds } });
  if (asked && asked !== true && asked.advances?.length) or.push({ id: { in: asked.advances } });
  if (counted.length) or.push({ shiftId: { in: counted } });
  if (fiscal.length) or.push({ hdmRseq: { in: fiscal.map((f) => f.rseq) }, hdmCrn: { in: [...new Set(fiscal.map((f) => f.crn))] } });
  return { orders, advances: or.length ? await client.advance.findMany({ where: { storeId, OR: or } }) : [] };
}

async function loadProducts(client: Tx, scope: DbScope, soldIds: string[]) {
  const pick = scope.products;
  const storeId = scope.store ?? "";
  if (!pick) return { products: [], barcodes: [], branchStock: [] };
  if (pick === "all") {
    const [products, barcodes, branchStock] = await Promise.all([
      client.product.findMany({ where: { storeId } }),
      client.productBarcode.findMany({ where: { storeId } }),
      client.branchStock.findMany({ where: { branch: { storeId } } }),
    ]);
    return { products, barcodes, branchStock };
  }
  const ids = new Set([...(pick.ids ?? []), ...soldIds]);
  if (pick.barcodes?.length) {
    const rows = await byParts(pick.barcodes, (part) => client.productBarcode.findMany({ where: { storeId, barcode: { in: part } }, select: { productId: true } }));
    for (const row of rows) ids.add(row.productId);
  }
  if (pick.low) {
    const rows = await client.$queryRaw<Array<{ productId: string }>>`
      SELECT DISTINCT s."productId" FROM "BranchStock" s JOIN "Branch" b ON b.id = s."branchId"
      WHERE b."storeId" = ${storeId} AND s."stockQty" <= s."minStockQty"`;
    for (const row of rows) ids.add(row.productId);
  }
  const products = await byParts([...ids], (part) => client.product.findMany({ where: { storeId, id: { in: part } } }));
  const or: Prisma.ProductWhereInput[] = [];
  if (pick.skus?.length) or.push({ sku: { in: pick.skus } });
  if (pick.weighed) or.push({ weightPlu: { not: null } });
  if (pick.tillCodes?.length) or.push({ tillCode: { in: pick.tillCodes } });
  if (pick.updatedFrom !== undefined) or.push(pick.updatedFrom ? { updatedAt: { gte: new Date(pick.updatedFrom) } } : {});
  if (or.length) {
    const known = new Set(products.map((p) => p.id));
    const more = await client.product.findMany({ where: or.some((w) => Object.keys(w).length === 0) ? { storeId } : { storeId, OR: or } });
    products.push(...more.filter((p) => !known.has(p.id)));
  }
  const found = products.map((p) => p.id);
  const [barcodes, branchStock] = await Promise.all([
    byParts(found, (part) => client.productBarcode.findMany({ where: { productId: { in: part } } })),
    byParts(found, (part) => client.branchStock.findMany({ where: { productId: { in: part } } })),
  ]);
  return { products, barcodes, branchStock };
}

type EventRow = Omit<Prisma.SyncEventGetPayload<object>, "payloadJson">;

async function loadEvents(client: Tx, scope: DbScope): Promise<EventRow[]> {
  const pick = scope.events;
  const storeId = scope.store ?? "";
  if (!pick) return [];
  // содержимое старых событий кассы никому не нужно, только их ключи
  const rows: EventRow[] = pick.keys?.length
    ? await byParts(pick.keys, (part) => client.syncEvent.findMany({ where: { storeId, idempotencyKey: { in: part } }, omit: { payloadJson: true } }))
    : [];
  if (pick.perTill || pick.latest) {
    const known = new Set(rows.map((row) => row.id));
    const tills = await client.terminal.findMany({ where: { storeId }, select: { id: true } });
    for (const till of tills) {
      const last = await client.syncEvent.findFirst({ where: { storeId, terminalId: till.id }, orderBy: { receivedAt: "desc" }, omit: { payloadJson: true } });
      if (last && !known.has(last.id)) rows.push(last);
    }
  }
  return rows;
}

function storeFromRow(row: Prisma.StoreGetPayload<object>): Store {
  return {
    id: row.id,
    publicId: row.publicId || row.code,
    code: row.code || row.publicId,
    organizationId: row.organizationId,
    name: row.name,
    address: row.address,
    taxRegime: row.taxRegime as TaxRegime,
    defaultDep: row.defaultDep,
    industries: Array.isArray(row.industries) && row.industries.length ? row.industries : ["grocery"],
    allIndustries: Boolean(row.allIndustries),
    status: row.status,
    syncToken: row.syncToken,
    cashierDiscountMax: row.cashierDiscountMax,
    newCardPct: num(row.newCardPct),
    takesOrders: row.takesOrders,
    createdAt: isoReq(row.createdAt),
  };
}

function terminalFromRow(row: Prisma.TerminalGetPayload<object>): Terminal {
  return {
    id: row.id,
    publicId: row.publicId || row.code,
    code: row.code || row.publicId,
    storeId: row.storeId,
    branchId: row.branchId,
    name: row.name,
    bindToken: row.bindToken,
    deviceId: row.deviceId,
    status: row.status,
    boundAt: iso(row.boundAt),
    lastSeenAt: iso(row.lastSeenAt),
    lastSyncAt: iso(row.lastSyncAt),
    hdmHost: row.hdmHost,
    hdmPort: row.hdmPort,
    hdmCrn: row.hdmCrn,
    useExtPOS: row.useExtPOS,
    scannerEnabled: row.scannerEnabled,
    scalesEnabled: row.scalesEnabled,
    printerHost: row.printerHost,
    printerPort: row.printerPort,
    hdmConfig: jsonObj(row.hdmConfig),
    createdAt: isoReq(row.createdAt),
  };
}

export async function loadAccess(): Promise<AccessRows> {
  const client = getPrismaClient();
  const [stores, users] = await Promise.all([
    client.store.findMany({ select: { id: true, status: true } }),
    client.user.findMany({ select: { id: true, storeId: true, role: true } }),
  ]);
  return { stores, users };
}

/** Магазин по ключу кассы одним запросом: касса спрашивает каждые 15 секунд, остальная база для этого не нужна. */
export async function findStoreByToken(token: string): Promise<Store | undefined> {
  const row = await getPrismaClient().store.findUnique({ where: { syncToken: token } });
  return row ? storeFromRow(row) : undefined;
}

/** Касса магазина на этом устройстве; `null`, если ключ, касса или устройство не сходятся либо магазин приостановлен. */
export async function findBoundTill(token: string, terminalId: string, deviceId: string): Promise<Terminal | null> {
  const row = await getPrismaClient().terminal.findFirst({ where: { id: terminalId, deviceId, store: { syncToken: token, status: { not: "suspended" } } } });
  return row ? terminalFromRow(row) : null;
}

async function loadDeliveries(client: Tx, storeId: string, { ids, latest }: NonNullable<DbScope["deliveries"]>) {
  const named = ids?.length ? await client.delivery.findMany({ where: { storeId, id: { in: ids } } }) : [];
  const recent = latest
    ? await client.delivery.findMany({
        where: { storeId, ...(latest.kind ? { kind: latest.kind } : {}), ...(latest.branchId ? { branchId: latest.branchId } : {}), ...(latest.from ? { createdAt: { gte: new Date(latest.from) } } : {}) },
        orderBy: { createdAt: "desc" },
        take: latest.limit,
      })
    : [];
  return [...named, ...recent.filter((row) => !ids?.includes(row.id))];
}

async function loadRows(client: Tx, scope: DbScope | null): Promise<DatabaseShape> {
  const db = emptyDatabase();
  const orgIds = !scope || scope.everyone ? null : await resolveOrganizations(client, scope);
  const org = orgIds ? { organizationId: { in: orgIds } } : {};
  const inStore = orgIds ? { store: { organizationId: { in: orgIds } } } : {};
  const storeId = scope?.store ?? "";
  const sales = scope
    ? await loadSales(client, scope)
    : {
        shifts: await client.shift.findMany(),
        receipts: await client.receipt.findMany(),
        receiptItems: await client.receiptItem.findMany(),
        cashOps: await client.cashOp.findMany(),
        counted: [] as string[],
      };
  const soldIds = scope?.sales?.receipts?.length ? sales.receiptItems.map((item) => item.productId) : [];
  const goods = scope
    ? await loadProducts(client, scope, soldIds)
    : { products: await client.product.findMany(), barcodes: await client.productBarcode.findMany(), branchStock: await client.branchStock.findMany() };
  const { shifts, receipts, receiptItems, cashOps } = sales;
  const { orders, advances } = scope ? await loadOrders(client, scope, sales.counted) : { orders: await client.customerOrder.findMany(), advances: await client.advance.findMany() };
  const { products, barcodes, branchStock } = goods;
  const catalogPick = scope ? scope.catalog : "all";
  const [organizations, stores, branches, terminals, users, queues, stockMoves, deliveries, suppliers, supplierPayments, supplierItems, expenses, moneyLines, taxQuarters, actions, discountRules, customers, productBatches, recipes, syncEvents, subscriptions, invoices, consents, emailOtps, masterCatalog, tariffPlans] =
    await Promise.all([
      client.organization.findMany({ where: orgIds ? { id: { in: orgIds } } : {} }),
      client.store.findMany({ where: org }),
      client.branch.findMany({ where: inStore }),
      client.terminal.findMany({ where: inStore }),
      client.user.findMany({ where: org }),
      !scope ? client.heldQueue.findMany() : scope.queues ? client.heldQueue.findMany({ where: { storeId } }) : NO_ROWS,
      !scope
        ? client.stockMovement.findMany()
        : scope.moves?.all
          ? client.stockMovement.findMany({ where: { storeId } })
          : scope.moves?.batches?.length || scope.moves?.since !== undefined
            ? client.stockMovement.findMany({
                where: {
                  storeId,
                  OR: [...(scope.moves.batches ?? []).map((batch) => ({ id: { startsWith: `${batch}:` } })), ...(scope.moves.since !== undefined ? [{ createdAt: { gte: new Date(scope.moves.since) } }] : [])],
                },
              })
            : NO_ROWS,
      !scope ? client.delivery.findMany() : scope.deliveries ? loadDeliveries(client, storeId, scope.deliveries) : NO_ROWS,
      !scope ? client.supplier.findMany() : scope.suppliers ? client.supplier.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.supplierPayment.findMany() : scope.suppliers ? client.supplierPayment.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.supplierItem.findMany() : scope.suppliers ? client.supplierItem.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.expense.findMany() : scope.money ? client.expense.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.moneyLine.findMany() : scope.money ? client.moneyLine.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.taxQuarter.findMany() : scope.money ? client.taxQuarter.findMany({ where: { storeId } }) : NO_ROWS,
      scope?.actions ? client.actionLog.findMany({ where: { storeId, at: { gte: new Date(scope.actions.from), lt: new Date(scope.actions.to) } } }) : NO_ROWS,
      !scope ? client.discountRule.findMany() : scope.discounts ? client.discountRule.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.customer.findMany() : scope.discounts ? client.customer.findMany({ where: { storeId } }) : NO_ROWS,
      !scope ? client.productBatch.findMany() : scope.batches ? client.productBatch.findMany({ where: { storeId, closedAt: null, ...(scope.batches === true ? {} : { deliveryId: { in: scope.batches.deliveries ?? [] } }) } }) : NO_ROWS,
      !scope ? client.recipe.findMany() : scope.recipes ? client.recipe.findMany({ where: { storeId } }) : NO_ROWS,
      scope ? loadEvents(client, scope) : client.syncEvent.findMany({ omit: { payloadJson: true } }),
      client.subscription.findMany({ where: org }),
      client.billingPayment.findMany({ where: org }),
      scope ? NO_ROWS : client.consentRecord.findMany(),
      !scope || scope.otp ? client.emailOtp.findMany({ where: scope?.otp ? { email: scope.otp.email } : {}, orderBy: { createdAt: "desc" } }) : NO_ROWS,
      !catalogPick ? NO_ROWS : catalogPick === "all" ? loadMasterCatalog(client) : loadCatalogByBarcodes(client, catalogPick.barcodes),
      client.tariffPlan.findMany(),
    ]);

  const barcodesByProduct = groupBy(barcodes, (row) => row.productId);
  const itemsByReceipt = groupBy(receiptItems, (row) => row.receiptId);

  db.organizations = organizations.map((row) => ({
    id: row.id,
    name: row.name,
    tin: row.tin,
    phone: row.phone,
    email: row.email,
    address: row.address,
    taxRegime: row.taxRegime as TaxRegime,
    createdAt: isoReq(row.createdAt),
  }));
  db.stores = stores.map(storeFromRow);
  db.branches = branches.map((row) => ({
    id: row.id,
    publicId: row.publicId || row.code,
    code: row.code || row.publicId,
    storeId: row.storeId,
    name: row.name,
    address: row.address,
    phone: row.phone,
    hdmHost: row.hdmHost,
    hdmPort: row.hdmPort,
    hdmCrn: row.hdmCrn,
    useExtPOS: row.useExtPOS,
    hdmUseExtPOS: row.hdmUseExtPOS,
    isDefault: row.isDefault,
    createdAt: isoReq(row.createdAt),
  }));
  db.terminals = terminals.map(terminalFromRow);
  db.users = users.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    email: row.email,
    phone: row.phone,
    name: row.name,
    role: row.role,
    passwordHash: row.passwordHash,
    pinHash: row.pinHash ?? null,
    googleId: row.googleId,
    emailVerified: row.emailVerified,
    locale: isLocale(row.locale) ? row.locale : null,
    createdAt: isoReq(row.createdAt),
  }));
  db.products = products.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    sku: row.sku,
    nameHy: row.nameHy,
    nameRu: row.nameRu,
    adgCode: row.adgCode,
    dep: row.dep,
    unit: row.unit,
    salePriceAmd: row.salePriceAmd,
    costPriceAmd: numOrNull(row.costPriceAmd),
    wholesalePriceAmd: row.wholesalePriceAmd,
    wholesaleFromQty: num(row.wholesaleFromQty),
    isMaterial: row.isMaterial,
    stockQty: num(row.stockQty),
    minStockQty: num(row.minStockQty),
    weightPlu: row.weightPlu,
    tillCode: row.tillCode ?? null,
    brand: row.brand,
    isActive: row.isActive,
    isQuickTile: Boolean(row.isQuickTile),
    barcodes: (barcodesByProduct.get(row.id) ?? []).map((b) => b.barcode),
    updatedAt: isoReq(row.updatedAt),
  }));
  db.branchStock = branchStock.map((row) => ({
    branchId: row.branchId,
    productId: row.productId,
    stockQty: num(row.stockQty ?? row.quantity),
    quantity: num(row.quantity ?? row.stockQty),
    minStockQty: num(row.minStockQty),
    salePriceAmd: row.salePriceAmd ?? row.priceOverride,
    priceOverride: row.priceOverride ?? row.salePriceAmd,
  }));
  db.shifts = shifts.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    cashierId: row.cashierId,
    openedAt: isoReq(row.openedAt),
    closedAt: iso(row.closedAt),
    openingCashAmd: row.openingCashAmd,
    closingCashAmd: row.closingCashAmd,
    expectedCashAmd: row.expectedCashAmd == null ? null : num(row.expectedCashAmd),
    zReportFiscal: row.zReportFiscal,
  }));
  db.receipts = receipts.map((row) => ({
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    shiftId: row.shiftId,
    type: row.type,
    originalReceiptId: row.originalReceiptId,
    totalAmd: num(row.totalAmd),
    cashAmd: num(row.cashAmd),
    cardAmd: num(row.cardAmd),
    idramAmd: num(row.idramAmd),
    useExtPOS: row.useExtPOS,
    hdmCrn: row.hdmCrn,
    hdmRseq: row.hdmRseq,
    hdmFiscal: row.hdmFiscal,
    customerId: row.customerId,
    prepaidAmd: num(row.prepaidAmd),
    creditAmd: num(row.creditAmd),
    orderId: row.orderId,
    createdAt: isoReq(row.createdAt),
    items: (itemsByReceipt.get(row.id) ?? [])
      .map((item) => ({
        id: item.id,
        receiptId: item.receiptId,
        rpid: item.rpid,
        productId: item.productId,
        productName: item.productName,
        adgCode: item.adgCode,
        dep: item.dep,
        unit: item.unit,
        qty: num(item.qty),
        unitPriceAmd: item.unitPriceAmd,
        discountAmd: num(item.discountAmd),
        lineTotalAmd: num(item.lineTotalAmd),
        costPriceAmd: numOrNull(item.costPriceAmd),
        discountBy: item.discountBy,
      })),
  }));
  db.cashOps = cashOps.map((row) => ({
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    shiftId: row.shiftId,
    isCashIn: row.isCashIn,
    amountAmd: row.amountAmd,
    description: row.description,
    createdAt: isoReq(row.createdAt),
  }));
  db.queues = queues.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    slot: row.slot,
    label: row.label,
    cashierId: row.cashierId,
    items: Array.isArray(row.itemsJson) ? (row.itemsJson as unknown as DatabaseShape["queues"][number]["items"]) : [],
    updatedAt: isoReq(row.updatedAt),
  }));
  db.stockMoves = stockMoves.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    branchId: row.branchId,
    productId: row.productId,
    type: row.type,
    qty: num(row.qty),
    costPriceAmd: numOrNull(row.costPriceAmd),
    note: row.note,
    counterpartBranchId: row.counterpartBranchId,
    beforeQty: numOrNull(row.beforeQty),
    createdAt: isoReq(row.createdAt),
  }));
  db.deliveries = deliveries.map((row) => ({
    id: row.id,
    storeId: row.storeId,
    branchId: row.branchId,
    supplier: row.supplier,
    number: row.number,
    invoiceDate: row.invoiceDate,
    totalAmd: num(row.totalAmd),
    positions: row.positions,
    kind: row.kind === "count" || row.kind === "supplier_return" || row.kind === "transfer" || row.kind === "production" ? row.kind : "receive",
    surplusAmd: num(row.surplusAmd),
    shortageAmd: num(row.shortageAmd),
    author: row.author,
    toBranchId: row.toBranchId,
    originalId: row.originalId,
    otherAmd: num(row.otherAmd),
    inDebt: row.inDebt,
    canceledAt: iso(row.canceledAt),
    createdAt: isoReq(row.createdAt),
  }));
  db.suppliers = suppliers.map((row) => ({ ...row, openingAmd: num(row.openingAmd), createdAt: isoReq(row.createdAt) }));
  db.supplierPayments = supplierPayments.map((row) => ({ ...row, amountAmd: num(row.amountAmd), method: row.method === "bank" ? "bank" : "cash", canceledAt: iso(row.canceledAt), createdAt: isoReq(row.createdAt) }));
  db.supplierItems = supplierItems.map((row) => ({ ...row, factor: num(row.factor), updatedAt: isoReq(row.updatedAt) }));
  db.expenses = expenses.map((row) => ({ ...row, kind: row.kind as Expense["kind"], method: row.method as Expense["method"], amountAmd: num(row.amountAmd), canceledAt: iso(row.canceledAt), createdAt: isoReq(row.createdAt) }));
  db.moneyLines = moneyLines.map((row) => ({ ...row, source: row.source as MoneyLine["source"], state: row.state as MoneyLine["state"], amountAmd: num(row.amountAmd), createdAt: isoReq(row.createdAt) }));
  db.taxQuarters = taxQuarters.map((row) => ({
    ...row, extraSalesAmd: num(row.extraSalesAmd), extraCostsAmd: num(row.extraCostsAmd), carriedAmd: num(row.carriedAmd), kinds: row.kinds as TaxQuarter["kinds"],
    makeKinds: row.makeKinds as TaxQuarter["kinds"], makeExtraSalesAmd: num(row.makeExtraSalesAmd), makeExtraCostsAmd: num(row.makeExtraCostsAmd), makeCarriedAmd: num(row.makeCarriedAmd), marks: row.marks as TaxQuarter["marks"], updatedAt: isoReq(row.updatedAt),
  }));
  db.actions = actions.map((row) => ({ ...row, kind: row.kind as ActionLog["kind"], changes: row.changes as unknown as ActionLog["changes"], qty: num(row.qty), amountAmd: row.amountAmd === null ? null : num(row.amountAmd), at: isoReq(row.at) }));
  db.discountRules = discountRules.map((row) => ({
    ...row, pct: num(row.pct), minQty: num(row.minQty), target: row.target as StoredDiscountRule["target"], targetIds: row.targetIds as string[], days: row.days as number[], deletedAt: iso(row.deletedAt), updatedAt: isoReq(row.updatedAt),
  }));
  db.customers = customers.map((row) => ({ ...row, pct: num(row.pct), createdAt: isoReq(row.createdAt), updatedAt: isoReq(row.updatedAt) }));
  db.productBatches = productBatches.map((row) => ({ ...row, qty: num(row.qty), closedAt: iso(row.closedAt), createdAt: isoReq(row.createdAt) }));
  db.recipes = recipes.map((row) => ({ ...row, yieldQty: num(row.yieldQty), lines: row.lines as unknown as Recipe["lines"], label: row.label as unknown as Recipe["label"], deletedAt: iso(row.deletedAt), updatedAt: isoReq(row.updatedAt) }));
  db.orders = orders.map((row) => ({ ...row, lines: row.lines as unknown as StoredOrder["lines"], totalAmd: num(row.totalAmd), status: row.status as StoredOrder["status"], createdAt: isoReq(row.createdAt), updatedAt: isoReq(row.updatedAt) }));
  db.advances = advances.map((row): Advance => ({ ...row, cashAmd: num(row.cashAmd), cardAmd: num(row.cardAmd), createdAt: isoReq(row.createdAt) }));
  db.syncEvents = syncEvents.map((row) => ({
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    storeId: row.storeId,
    branchId: row.branchId,
    terminalId: row.terminalId,
    deviceId: row.deviceId,
    eventType: row.eventType,
    payload: {},
    receivedAt: isoReq(row.receivedAt),
  }));
  db.subscriptions = subscriptions.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    storeId: row.storeId,
    planId: row.planId,
    status: row.status,
    seatLimit: row.seatLimit,
    maxBranches: row.maxBranches,
    maxTerminals: row.maxTerminals,
    extraTills: row.extraTills,
    paidBranches: row.paidBranches,
    paidTerminals: row.paidTerminals,
    paidUntil: iso(row.paidUntil),
    trialEndsAt: isoReq(row.trialEndsAt),
    currentPeriodEnd: isoReq(row.currentPeriodEnd),
    graceEndsAt: iso(row.graceEndsAt),
    createdAt: isoReq(row.createdAt),
  }));
  db.invoices = invoices.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    storeId: row.storeId,
    billNo: row.billNo,
    planId: row.planId,
    amountAmd: row.amountAmd,
    months: row.months,
    extraTills: row.extraTills,
    validUntil: iso(row.validUntil),
    status: row.status,
    method: row.method,
    idramTransId: row.idramTransId,
    createdAt: isoReq(row.createdAt),
    paidAt: iso(row.paidAt),
    monthlyAmd: row.monthlyAmd,
    startsAt: iso(row.startsAt),
    refundAmd: row.refundAmd,
    refundedAt: iso(row.refundedAt),
  }));
  db.consents = consents.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    userId: row.userId,
    offerAccepted: row.offerAccepted,
    privacyAccepted: row.privacyAccepted,
    acceptedAt: isoReq(row.acceptedAt),
  }));
  db.emailOtps = emailOtps.map((row) => ({
    id: row.id,
    email: row.email,
    codeHash: row.codeHash,
    purpose: row.purpose,
    expiresAt: isoReq(row.expiresAt),
    consumedAt: iso(row.consumedAt),
    createdAt: isoReq(row.createdAt),
  }));
  db.masterCatalog = masterCatalog.map((row) => ({ ...row }));
  db.tariffPlans = tariffPlans.map((row) => ({
    id: row.id,
    code: row.code,
    nameHy: row.nameHy,
    nameRu: row.nameRu,
    priceAmd: row.priceAmd,
    maxBranches: row.maxBranches,
    maxTerminals: row.maxTerminals,
    extraTillAmd: row.extraTillAmd,
    nextPriceAmd: row.nextPriceAmd,
    nextExtraTillAmd: row.nextExtraTillAmd,
    nextPriceAt: iso(row.nextPriceAt),
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    featuresJson: jsonObj(row.featuresJson) ?? {},
    createdAt: isoReq(row.createdAt),
    updatedAt: isoReq(row.updatedAt),
  }));

  return db;
}

export async function loadDatabaseFromPrisma(scope: DbScope | null = null, client: Tx = getPrismaClient()): Promise<DatabaseShape> {
  return ensureChainShape(normalizeDatabase(await loadRows(client, scope)));
}

type Table = Exclude<keyof DatabaseShape, "version">;

/** Порядок записи: сначала те, на кого ссылаются. Удаление идёт в обратном порядке. */
const TABLES = [
  "organizations", "stores", "branches", "terminals", "users", "products", "branchStock", "shifts", "receipts", "cashOps", "queues",
  "stockMoves", "deliveries", "suppliers", "supplierPayments", "supplierItems", "expenses", "moneyLines", "taxQuarters", "actions", "discountRules", "customers", "productBatches", "recipes", "orders", "advances", "syncEvents", "subscriptions", "invoices", "consents", "emailOtps", "masterCatalog", "tariffPlans",
] as const satisfies readonly Table[];

type Fingerprint = Record<Table, Map<string, string>>;

function rowKey(row: object): string {
  const { id, branchId, productId } = row as { id?: string; branchId?: string; productId?: string };
  return id ?? `${branchId}:${productId}`;
}

function fingerprint(db: DatabaseShape): Fingerprint {
  return Object.fromEntries(
    TABLES.map((table) => [table, new Map((db[table] as object[]).map((row) => [rowKey(row), JSON.stringify(row)]))])
  ) as Fingerprint;
}

/**
 * Читает нужную операции часть базы, выполняет изменение и записывает только то, что изменилось.
 * Операции одного магазина идут по очереди, разные магазины друг друга не ждут.
 */
export async function mutatePrismaDatabase<T>(scope: DbScope | null, fn: (db: DatabaseShape) => T): Promise<{ result: T; db: DatabaseShape }> {
  let catalogTouched = false;
  const done = await withPrismaTransaction(scope, async (tx) => {
    const rows = await loadRows(tx, scope);
    const before = fingerprint(rows);
    const db = ensureChainShape(normalizeDatabase(rows));
    const result = fn(scope ? guarded(db, scope) : db);
    const after = ensureChainShape(normalizeDatabase(db));
    const changed = emptyDatabase();
    const removed = {} as Record<Table, string[]>;
    for (const table of TABLES) {
      const old = before[table];
      const list = after[table] as object[];
      (changed as unknown as Record<Table, object[]>)[table] = list.filter((row) => old.get(rowKey(row)) !== JSON.stringify(row));
      const alive = new Set(list.map(rowKey));
      removed[table] = [...old.keys()].filter((key) => !alive.has(key));
    }
    await deleteRows(tx, removed);
    await writeRows(tx, changed, before);
    catalogTouched = changed.masterCatalog.length > 0 || removed.masterCatalog.length > 0;
    return { result, db: after };
  });
  if (catalogTouched) catalogCache = null;
  return done;
}

const CHUNK = 1000;

function chunks<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));
}

async function deleteRows(tx: Tx, removed: Record<Table, string[]>): Promise<void> {
  const each = async (table: Table, run: (ids: string[]) => Promise<unknown>) => {
    for (const ids of chunks(removed[table])) await run(ids);
  };
  const where = (ids: string[]) => ({ where: { id: { in: ids } } });
  await each("receipts", (ids) => tx.receipt.deleteMany(where(ids)));
  await each("cashOps", (ids) => tx.cashOp.deleteMany(where(ids)));
  await each("queues", (ids) => tx.heldQueue.deleteMany(where(ids)));
  await each("stockMoves", (ids) => tx.stockMovement.deleteMany(where(ids)));
  await each("deliveries", (ids) => tx.delivery.deleteMany(where(ids)));
  await each("suppliers", (ids) => tx.supplier.deleteMany(where(ids)));
  await each("supplierPayments", (ids) => tx.supplierPayment.deleteMany(where(ids)));
  await each("supplierItems", (ids) => tx.supplierItem.deleteMany(where(ids)));
  await each("expenses", (ids) => tx.expense.deleteMany(where(ids)));
  await each("moneyLines", (ids) => tx.moneyLine.deleteMany(where(ids)));
  await each("taxQuarters", (ids) => tx.taxQuarter.deleteMany(where(ids)));
  await each("syncEvents", (ids) => tx.syncEvent.deleteMany(where(ids)));
  await each("shifts", (ids) => tx.shift.deleteMany(where(ids)));
  await each("branchStock", (keys) =>
    tx.branchStock.deleteMany({
      where: { OR: keys.map((key) => ({ branchId: key.slice(0, key.indexOf(":")), productId: key.slice(key.indexOf(":") + 1) })) },
    })
  );
  await each("products", (ids) => tx.product.deleteMany(where(ids)));
  await each("terminals", (ids) => tx.terminal.deleteMany(where(ids)));
  await each("branches", (ids) => tx.branch.deleteMany(where(ids)));
  await each("invoices", (ids) => tx.billingPayment.deleteMany(where(ids)));
  await each("subscriptions", (ids) => tx.subscription.deleteMany(where(ids)));
  await each("consents", (ids) => tx.consentRecord.deleteMany(where(ids)));
  await each("users", (ids) => tx.user.deleteMany(where(ids)));
  await each("stores", (ids) => tx.store.deleteMany(where(ids)));
  await each("organizations", (ids) => tx.organization.deleteMany(where(ids)));
  await each("emailOtps", (ids) => tx.emailOtp.deleteMany(where(ids)));
  await each("masterCatalog", (ids) => tx.masterCatalogItem.deleteMany(where(ids)));
  await each("tariffPlans", (ids) => tx.tariffPlan.deleteMany(where(ids)));
}

/** Полная запись в пустую базу (тесты и первичное наполнение). */
export async function persistDatabaseToPrisma(db: DatabaseShape, client: Tx = getPrismaClient()): Promise<void> {
  const snapshot = ensureChainShape(normalizeDatabase(db));
  seedTariffPlans(snapshot);
  await writeRows(client, snapshot, fingerprint(emptyDatabase()));
}

/** Пишет переданные строки. `before` нужен, чтобы новые товары вставлять пачкой, а не по одному. */
async function writeRows(client: Tx, snapshot: DatabaseShape, before: Fingerprint): Promise<void> {

  for (const row of snapshot.organizations) {
    await client.organization.upsert({
      where: { id: row.id },
      create: { ...row, createdAt: new Date(row.createdAt) },
      update: {
        name: row.name,
        tin: row.tin,
        phone: row.phone,
        email: row.email,
        address: row.address,
        taxRegime: row.taxRegime,
      },
    });
  }
  for (const row of snapshot.stores) {
    await client.store.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        code: row.code || row.publicId,
        publicId: row.publicId || row.code,
        organizationId: row.organizationId,
        name: row.name,
        address: row.address,
        taxRegime: row.taxRegime,
        defaultDep: row.defaultDep,
        industries: row.industries?.length ? row.industries : ["grocery"],
        allIndustries: Boolean(row.allIndustries),
        status: row.status,
        syncToken: row.syncToken,
        cashierDiscountMax: row.cashierDiscountMax,
        newCardPct: row.newCardPct,
        takesOrders: row.takesOrders,
        createdAt: new Date(row.createdAt),
      },
      update: {
        code: row.code || row.publicId,
        publicId: row.publicId || row.code,
        name: row.name,
        address: row.address,
        taxRegime: row.taxRegime,
        cashierDiscountMax: row.cashierDiscountMax,
        newCardPct: row.newCardPct,
        takesOrders: row.takesOrders,
        defaultDep: row.defaultDep,
        industries: row.industries?.length ? row.industries : ["grocery"],
        allIndustries: Boolean(row.allIndustries),
        status: row.status,
        syncToken: row.syncToken,
      },
    });
  }
  for (const row of snapshot.branches) {
    await client.branch.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        code: row.code || row.publicId,
        publicId: row.publicId || row.code,
        storeId: row.storeId,
        name: row.name,
        address: row.address,
        phone: row.phone,
        hdmHost: row.hdmHost,
        hdmPort: row.hdmPort,
        hdmCrn: row.hdmCrn,
        hdmUseExtPOS: row.hdmUseExtPOS ?? row.useExtPOS,
        useExtPOS: row.useExtPOS,
        isDefault: row.isDefault,
        createdAt: new Date(row.createdAt),
      },
      update: {
        name: row.name,
        address: row.address,
        phone: row.phone,
        hdmHost: row.hdmHost,
        hdmPort: row.hdmPort,
        hdmCrn: row.hdmCrn,
        hdmUseExtPOS: row.hdmUseExtPOS ?? row.useExtPOS,
        useExtPOS: row.useExtPOS,
        isDefault: row.isDefault,
      },
    });
  }
  for (const row of snapshot.terminals) {
    await client.terminal.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        code: row.code || row.publicId,
        publicId: row.publicId || row.code,
        storeId: row.storeId,
        branchId: row.branchId,
        name: row.name,
        bindToken: row.bindToken,
        deviceId: row.deviceId,
        status: row.status,
        boundAt: row.boundAt ? new Date(row.boundAt) : null,
        lastSeenAt: row.lastSeenAt ? new Date(row.lastSeenAt) : null,
        lastSyncAt: row.lastSyncAt ? new Date(row.lastSyncAt) : null,
        hdmHost: row.hdmHost,
        hdmPort: row.hdmPort,
        hdmCrn: row.hdmCrn,
        useExtPOS: row.useExtPOS,
        scannerEnabled: row.scannerEnabled,
        scalesEnabled: row.scalesEnabled,
        printerHost: row.printerHost,
        printerPort: row.printerPort,
        hdmConfig: (row.hdmConfig ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        createdAt: new Date(row.createdAt),
      },
      update: {
        branchId: row.branchId,
        name: row.name,
        bindToken: row.bindToken,
        deviceId: row.deviceId,
        status: row.deviceId ? "bound" : row.status === "disabled" ? "disabled" : "unbound",
        boundAt: row.boundAt ? new Date(row.boundAt) : null,
        lastSeenAt: row.lastSeenAt ? new Date(row.lastSeenAt) : null,
        lastSyncAt: row.lastSyncAt ? new Date(row.lastSyncAt) : null,
        hdmHost: row.hdmHost,
        hdmPort: row.hdmPort,
        hdmCrn: row.hdmCrn,
        useExtPOS: row.useExtPOS,
        scannerEnabled: row.scannerEnabled,
        scalesEnabled: row.scalesEnabled,
        printerHost: row.printerHost,
        printerPort: row.printerPort,
        hdmConfig: (row.hdmConfig ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
  }
  for (const row of snapshot.users) {
    await client.user.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        organizationId: row.organizationId,
        storeId: row.storeId,
        branchId: row.branchId,
        terminalId: row.terminalId,
        email: row.email,
        phone: row.phone,
        name: row.name,
        role: row.role,
        passwordHash: row.passwordHash,
        pinHash: row.pinHash,
        googleId: row.googleId,
        emailVerified: row.emailVerified,
        locale: row.locale ?? null,
        createdAt: new Date(row.createdAt),
      },
      update: {
        branchId: row.branchId,
        terminalId: row.terminalId,
        email: row.email,
        phone: row.phone,
        name: row.name,
        role: row.role,
        passwordHash: row.passwordHash,
        pinHash: row.pinHash,
        googleId: row.googleId,
        emailVerified: row.emailVerified,
        locale: row.locale ?? null,
      },
    });
  }
  // штрихкод мог перейти к другому товару: сначала освобождаем коды всех изменённых товаров
  for (const rows of chunks(snapshot.products)) {
    await client.productBarcode.deleteMany({ where: { productId: { in: rows.map((row) => row.id) } } });
  }
  const productData = (row: Product) => ({
    sku: row.sku,
    nameHy: row.nameHy,
    nameRu: row.nameRu,
    adgCode: row.adgCode,
    dep: row.dep,
    unit: row.unit,
    salePriceAmd: row.salePriceAmd,
    costPriceAmd: row.costPriceAmd,
    wholesalePriceAmd: row.wholesalePriceAmd ?? null,
    wholesaleFromQty: row.wholesaleFromQty ?? 0,
    isMaterial: Boolean(row.isMaterial),
    stockQty: row.stockQty,
    minStockQty: row.minStockQty,
    weightPlu: row.weightPlu,
    tillCode: row.tillCode ?? null,
    brand: row.brand,
    isActive: row.isActive,
    isQuickTile: Boolean(row.isQuickTile),
    updatedAt: new Date(row.updatedAt),
  });
  for (const rows of chunks(snapshot.products.filter((row) => !before.products.has(row.id)))) {
    await client.product.createMany({ data: rows.map((row) => ({ id: row.id, storeId: row.storeId, ...productData(row) })) });
  }
  for (const row of snapshot.products.filter((r) => before.products.has(r.id))) {
    await client.product.update({ where: { id: row.id }, data: productData(row) });
  }
  const barcodes = snapshot.products.flatMap((row) =>
    row.barcodes.map((barcode) => ({ id: newId(), storeId: row.storeId, barcode, productId: row.id }))
  );
  for (const data of chunks(barcodes)) await client.productBarcode.createMany({ data });
  const stockData = (row: BranchStock) => ({
    quantity: row.quantity ?? row.stockQty,
    stockQty: row.stockQty,
    minStockQty: row.minStockQty,
    priceOverride: row.priceOverride ?? row.salePriceAmd,
    salePriceAmd: row.salePriceAmd,
  });
  for (const rows of chunks(snapshot.branchStock.filter((row) => !before.branchStock.has(rowKey(row))))) {
    await client.branchStock.createMany({
      data: rows.map((row) => ({ branchId: row.branchId, productId: row.productId, ...stockData(row) })),
    });
  }
  for (const row of snapshot.branchStock.filter((r) => before.branchStock.has(rowKey(r)))) {
    await client.branchStock.update({
      where: { branchId_productId: { branchId: row.branchId, productId: row.productId } },
      data: stockData(row),
    });
  }
  for (const row of snapshot.shifts) {
    await client.shift.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        storeId: row.storeId,
        branchId: row.branchId,
        terminalId: row.terminalId,
        cashierId: row.cashierId,
        openedAt: new Date(row.openedAt),
        closedAt: row.closedAt ? new Date(row.closedAt) : null,
        openingCashAmd: row.openingCashAmd,
        closingCashAmd: row.closingCashAmd,
        expectedCashAmd: row.expectedCashAmd,
        zReportFiscal: row.zReportFiscal,
      },
      update: {
        closedAt: row.closedAt ? new Date(row.closedAt) : null,
        closingCashAmd: row.closingCashAmd,
        expectedCashAmd: row.expectedCashAmd,
        zReportFiscal: row.zReportFiscal,
      },
    });
  }
  for (const row of snapshot.receipts) {
    await client.receipt.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        idempotencyKey: row.idempotencyKey,
        storeId: row.storeId,
        branchId: row.branchId,
        terminalId: row.terminalId,
        shiftId: row.shiftId,
        type: row.type,
        originalReceiptId: row.originalReceiptId,
        totalAmd: row.totalAmd,
        cashAmd: row.cashAmd,
        cardAmd: row.cardAmd,
        idramAmd: row.idramAmd,
        useExtPOS: row.useExtPOS,
        hdmCrn: row.hdmCrn,
        hdmRseq: row.hdmRseq,
        hdmFiscal: row.hdmFiscal,
        customerId: row.customerId ?? null,
        prepaidAmd: row.prepaidAmd ?? 0,
        creditAmd: row.creditAmd ?? 0,
        orderId: row.orderId ?? null,
        createdAt: new Date(row.createdAt),
      },
      update: {
        hdmCrn: row.hdmCrn,
        hdmRseq: row.hdmRseq,
        hdmFiscal: row.hdmFiscal,
      },
    });
    for (const item of row.items) {
      await client.receiptItem.upsert({
        where: { id: item.id },
        create: {
          id: item.id,
          receiptId: row.id,
          rpid: item.rpid,
          productId: item.productId,
          productName: item.productName,
          adgCode: item.adgCode,
          dep: item.dep,
          unit: item.unit,
          qty: item.qty,
          unitPriceAmd: item.unitPriceAmd,
          discountAmd: item.discountAmd,
          lineTotalAmd: item.lineTotalAmd,
          costPriceAmd: item.costPriceAmd ?? null,
          discountBy: item.discountBy ?? null,
        },
        update: {
          qty: item.qty,
          lineTotalAmd: item.lineTotalAmd,
        },
      });
    }
  }
  for (const row of snapshot.cashOps) {
    await client.cashOp.upsert({
      where: { id: row.id },
      create: {
        ...row,
        createdAt: new Date(row.createdAt),
      },
      update: {
        amountAmd: row.amountAmd,
        description: row.description,
      },
    });
  }
  for (const row of snapshot.queues) {
    await client.heldQueue.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        storeId: row.storeId,
        branchId: row.branchId,
        terminalId: row.terminalId,
        slot: row.slot,
        label: row.label,
        cashierId: row.cashierId,
        itemsJson: row.items as unknown as Prisma.InputJsonValue,
        updatedAt: new Date(row.updatedAt),
      },
      update: {
        cashierId: row.cashierId,
        itemsJson: row.items as unknown as Prisma.InputJsonValue,
      },
    });
  }
  for (const rows of chunks(snapshot.stockMoves.filter((row) => !before.stockMoves.has(row.id)))) {
    await client.stockMovement.createMany({ data: rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt) })) });
  }
  for (const row of snapshot.stockMoves.filter((r) => before.stockMoves.has(r.id))) {
    await client.stockMovement.update({ where: { id: row.id }, data: { branchId: row.branchId, note: row.note } });
  }
  for (const row of snapshot.deliveries) {
    const canceledAt = row.canceledAt ? new Date(row.canceledAt) : null;
    await client.delivery.upsert({
      where: { id: row.id },
      create: { ...row, canceledAt, createdAt: new Date(row.createdAt) },
      update: { branchId: row.branchId, supplier: row.supplier, inDebt: row.inDebt, canceledAt },
    });
  }
  for (const row of snapshot.suppliers) {
    const { id, createdAt, ...rest } = row;
    await client.supplier.upsert({ where: { id }, create: { ...rest, id, createdAt: new Date(createdAt) }, update: { name: rest.name, key: rest.key, tin: rest.tin, phone: rest.phone, note: rest.note, openingAmd: rest.openingAmd } });
  }
  for (const row of snapshot.supplierPayments) {
    const canceledAt = row.canceledAt ? new Date(row.canceledAt) : null;
    await client.supplierPayment.upsert({ where: { id: row.id }, create: { ...row, canceledAt, createdAt: new Date(row.createdAt) }, update: { supplierKey: row.supplierKey, canceledAt } });
  }
  for (const row of snapshot.expenses) {
    const canceledAt = row.canceledAt ? new Date(row.canceledAt) : null;
    await client.expense.upsert({ where: { id: row.id }, create: { ...row, canceledAt, createdAt: new Date(row.createdAt) }, update: { canceledAt } });
  }
  for (const row of snapshot.moneyLines) {
    await client.moneyLine.upsert({ where: { id: row.id }, create: { ...row, createdAt: new Date(row.createdAt) }, update: { state: row.state, refId: row.refId } });
  }
  for (const row of snapshot.discountRules) {
    const { id, storeId, ...rest } = row;
    const fresh = { ...rest, deletedAt: row.deletedAt ? new Date(row.deletedAt) : null, updatedAt: new Date(row.updatedAt) };
    await client.discountRule.upsert({ where: { id }, create: { id, storeId, ...fresh }, update: fresh });
  }
  for (const row of snapshot.productBatches) {
    const closedAt = row.closedAt ? new Date(row.closedAt) : null;
    await client.productBatch.upsert({ where: { id: row.id }, create: { ...row, closedAt, createdAt: new Date(row.createdAt) }, update: { closedAt } });
  }
  for (const row of snapshot.recipes) {
    const { id, storeId, productId, deletedAt, ...rest } = row;
    const fresh = { ...rest, lines: row.lines as unknown as Prisma.InputJsonValue, label: row.label ? (row.label as unknown as Prisma.InputJsonValue) : Prisma.DbNull, deletedAt: deletedAt ? new Date(deletedAt) : null, updatedAt: new Date(row.updatedAt) };
    await client.recipe.upsert({ where: { id }, create: { id, storeId, productId, ...fresh }, update: fresh });
  }
  for (const row of snapshot.orders) {
    const { id, storeId, createdAt, ...rest } = row;
    const fresh = { ...rest, lines: row.lines as unknown as Prisma.InputJsonValue, updatedAt: new Date(row.updatedAt) };
    await client.customerOrder.upsert({ where: { id }, create: { id, storeId, createdAt: new Date(createdAt), ...fresh }, update: fresh });
  }
  // чек не переписывают: аванс только добавляется
  if (snapshot.advances.length > 0) await client.advance.createMany({ data: snapshot.advances.map((row) => ({ ...row, createdAt: new Date(row.createdAt) })), skipDuplicates: true });
  for (const row of snapshot.customers) {
    const { id, storeId, createdAt, ...rest } = row;
    const fresh = { ...rest, updatedAt: new Date(row.updatedAt) };
    await client.customer.upsert({ where: { id }, create: { id, storeId, createdAt: new Date(createdAt), ...fresh }, update: fresh });
  }
  for (const rows of chunks(snapshot.actions)) {
    await client.actionLog.createMany({ data: rows.map((row) => ({ ...row, at: new Date(row.at), changes: row.changes as unknown as Prisma.InputJsonValue })), skipDuplicates: true });
  }
  for (const row of snapshot.taxQuarters) {
    const { id, storeId, quarter, updatedAt, ...rest } = row;
    const fresh = { ...rest, updatedAt: new Date(updatedAt) };
    await client.taxQuarter.upsert({ where: { id }, create: { id, storeId, quarter, ...fresh }, update: fresh });
  }
  for (const row of snapshot.supplierItems) {
    const updatedAt = new Date(row.updatedAt);
    await client.supplierItem.upsert({ where: { id: row.id }, create: { ...row, updatedAt }, update: { productId: row.productId, factor: row.factor, updatedAt } });
  }
  for (const row of snapshot.syncEvents) {
    await client.syncEvent.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        idempotencyKey: row.idempotencyKey,
        storeId: row.storeId,
        branchId: row.branchId,
        terminalId: row.terminalId,
        deviceId: row.deviceId,
        eventType: row.eventType,
        payloadJson: row.payload as Prisma.InputJsonValue,
        receivedAt: new Date(row.receivedAt),
      },
      update: {},
    });
  }
  for (const row of snapshot.subscriptions) {
    await client.subscription.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        organizationId: row.organizationId,
        storeId: row.storeId,
        planId: row.planId,
        status: row.status,
        seatLimit: row.seatLimit,
        maxBranches: row.maxBranches,
        maxTerminals: row.maxTerminals,
        extraTills: row.extraTills,
        paidBranches: row.paidBranches,
        paidTerminals: row.paidTerminals,
        paidUntil: row.paidUntil ? new Date(row.paidUntil) : null,
        trialEndsAt: new Date(row.trialEndsAt),
        currentPeriodEnd: new Date(row.currentPeriodEnd),
        graceEndsAt: row.graceEndsAt ? new Date(row.graceEndsAt) : null,
        createdAt: new Date(row.createdAt),
      },
      update: {
        planId: row.planId,
        status: row.status,
        seatLimit: row.seatLimit,
        maxBranches: row.maxBranches,
        maxTerminals: row.maxTerminals,
        extraTills: row.extraTills,
        paidBranches: row.paidBranches,
        paidTerminals: row.paidTerminals,
        paidUntil: row.paidUntil ? new Date(row.paidUntil) : null,
        trialEndsAt: new Date(row.trialEndsAt),
        currentPeriodEnd: new Date(row.currentPeriodEnd),
        graceEndsAt: row.graceEndsAt ? new Date(row.graceEndsAt) : null,
      },
    });
  }
  for (const row of snapshot.invoices) {
    await client.billingPayment.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        organizationId: row.organizationId,
        storeId: row.storeId,
        billNo: row.billNo,
        planId: row.planId,
        amountAmd: row.amountAmd,
        months: row.months,
        extraTills: row.extraTills,
        validUntil: row.validUntil ? new Date(row.validUntil) : null,
        status: row.status,
        method: row.method,
        idramTransId: row.idramTransId,
        createdAt: new Date(row.createdAt),
        paidAt: row.paidAt ? new Date(row.paidAt) : null,
        monthlyAmd: row.monthlyAmd ?? null,
        startsAt: row.startsAt ? new Date(row.startsAt) : null,
        refundAmd: row.refundAmd ?? null,
        refundedAt: row.refundedAt ? new Date(row.refundedAt) : null,
      },
      update: {
        status: row.status,
        method: row.method,
        idramTransId: row.idramTransId,
        paidAt: row.paidAt ? new Date(row.paidAt) : null,
        startsAt: row.startsAt ? new Date(row.startsAt) : null,
        refundAmd: row.refundAmd ?? null,
        refundedAt: row.refundedAt ? new Date(row.refundedAt) : null,
      },
    });
  }
  for (const row of snapshot.consents) {
    await client.consentRecord.upsert({
      where: { id: row.id },
      create: { ...row, acceptedAt: new Date(row.acceptedAt) },
      update: {},
    });
  }
  for (const row of snapshot.emailOtps) {
    await client.emailOtp.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        email: row.email,
        codeHash: row.codeHash,
        purpose: row.purpose,
        expiresAt: new Date(row.expiresAt),
        consumedAt: row.consumedAt ? new Date(row.consumedAt) : null,
        createdAt: new Date(row.createdAt),
      },
      update: { expiresAt: new Date(row.expiresAt), consumedAt: row.consumedAt ? new Date(row.consumedAt) : null },
    });
  }
  const catalogData = (row: MasterCatalogItem) => ({
    barcode: row.barcode || null,
    nameHy: row.nameHy,
    nameRu: row.nameRu,
    unit: row.unit,
    atgCode: row.atgCode,
    category: row.category,
    categoryHy: row.categoryHy,
    categoryRu: row.categoryRu,
    industry: row.industry || "grocery",
    defaultQuickTile: Boolean(row.defaultQuickTile),
    brand: row.brand ?? "",
    updatedAt: new Date(row.updatedAt),
  });
  for (const rows of chunks(snapshot.masterCatalog.filter((row) => !before.masterCatalog.has(row.id)))) {
    // два магазина могли одновременно прислать один новый штрихкод: второй просто пропускается
    await client.masterCatalogItem.createMany({ data: rows.map((row) => ({ id: row.id, ...catalogData(row) })), skipDuplicates: true });
  }
  for (const row of snapshot.masterCatalog.filter((r) => before.masterCatalog.has(r.id))) {
    await client.masterCatalogItem.update({ where: { id: row.id }, data: catalogData(row) });
  }
  for (const row of snapshot.tariffPlans) {
    await client.tariffPlan.upsert({
      where: { code: row.code },
      create: {
        id: row.id,
        code: row.code,
        nameHy: row.nameHy,
        nameRu: row.nameRu,
        priceAmd: row.priceAmd,
        maxBranches: row.maxBranches,
        maxTerminals: row.maxTerminals,
        extraTillAmd: row.extraTillAmd,
        nextPriceAmd: row.nextPriceAmd,
        nextExtraTillAmd: row.nextExtraTillAmd,
        nextPriceAt: row.nextPriceAt ? new Date(row.nextPriceAt) : null,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
        featuresJson: row.featuresJson as Prisma.InputJsonValue,
        createdAt: new Date(row.createdAt),
        updatedAt: new Date(row.updatedAt),
      },
      update: {
        code: row.code,
        nameHy: row.nameHy,
        nameRu: row.nameRu,
        priceAmd: row.priceAmd,
        maxBranches: row.maxBranches,
        maxTerminals: row.maxTerminals,
        extraTillAmd: row.extraTillAmd,
        nextPriceAmd: row.nextPriceAmd,
        nextExtraTillAmd: row.nextExtraTillAmd,
        nextPriceAt: row.nextPriceAt ? new Date(row.nextPriceAt) : null,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
        featuresJson: row.featuresJson as Prisma.InputJsonValue,
      },
    });
  }
}

const LOCK = 872341;

/** Очередь по магазину. Общая база товаров и операции без магазина стоят каждая в своей очереди. */
async function lockScope(tx: Prisma.TransactionClient, scope: DbScope | null): Promise<void> {
  const names: string[] = [];
  if (!scope) names.push("*");
  else {
    if (!scope.everyone) names.push(...(await resolveOrganizations(tx, scope)));
    if (scope.catalog === "all") names.push("catalog");
    // регистрация, вход по коду и тарифы: одна почта или один тариф не должны измениться дважды
    if (names.length === 0 || scope.who?.email) names.push(`who:${scope.who?.email ?? ""}`);
  }
  for (const name of names.sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::int, hashtext(${name}))`;
}

export async function withPrismaTransaction<T>(scope: DbScope | null, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const prisma = getPrismaClient();
  return prisma.$transaction(
    async (tx) => {
      await lockScope(tx, scope);
      return fn(tx);
    },
    { timeout: 60000, maxWait: 20000 }
  );
}

export async function resetPrismaStore(): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction([
    prisma.receiptItem.deleteMany(),
    prisma.receipt.deleteMany(),
    prisma.advance.deleteMany(),
    prisma.customerOrder.deleteMany(),
    prisma.cashOp.deleteMany(),
    prisma.heldQueue.deleteMany(),
    prisma.stockMovement.deleteMany(),
    prisma.delivery.deleteMany(),
    prisma.supplier.deleteMany(),
    prisma.supplierPayment.deleteMany(),
    prisma.supplierItem.deleteMany(),
    prisma.expense.deleteMany(),
    prisma.moneyLine.deleteMany(),
    prisma.taxQuarter.deleteMany(),
    prisma.actionLog.deleteMany(),
    prisma.discountRule.deleteMany(),
    prisma.customer.deleteMany(),
    prisma.productBatch.deleteMany(),
    prisma.recipe.deleteMany(),
    prisma.taxInvoice.deleteMany(),
    prisma.taxAccount.deleteMany(),
    prisma.accountantAccess.deleteMany(),
    prisma.accountant.deleteMany(),
    prisma.syncEvent.deleteMany(),
    prisma.shift.deleteMany(),
    prisma.productBarcode.deleteMany(),
    prisma.branchStock.deleteMany(),
    prisma.product.deleteMany(),
    prisma.terminal.deleteMany(),
    prisma.branch.deleteMany(),
    prisma.billingPayment.deleteMany(),
    prisma.subscription.deleteMany(),
    prisma.consentRecord.deleteMany(),
    prisma.user.deleteMany(),
    prisma.store.deleteMany(),
    prisma.organization.deleteMany(),
    prisma.emailOtp.deleteMany(),
    prisma.masterCatalogItem.deleteMany(),
    prisma.tariffPlan.deleteMany(),
  ]);
}
