/**
 * Real PostgreSQL persistence via Prisma. Production never falls back to a JSON file.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { ensureChainShape } from "./chain";
import { prismaEnabled } from "./db-mode";
import { newId } from "./ids";
import { normalizeDatabase, seedTariffPlans } from "./normalize";
import { getPrismaClient } from "./prisma-client";
import {
  emptyDatabase,
  type BranchStock,
  type DatabaseShape,
  type MasterCatalogItem,
  type Product,
  type TaxRegime,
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

async function loadMasterCatalog(client: Tx): Promise<MasterCatalogItem[]> {
  const stamp = await client.masterCatalogItem.aggregate({ _count: true, _max: { updatedAt: true } });
  const version = `${stamp._count}:${stamp._max.updatedAt?.toISOString() ?? ""}`;
  if (catalogCache?.version !== version) {
    const rows = await client.masterCatalogItem.findMany();
    catalogCache = {
      version,
      rows: rows.map((row) => ({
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
        updatedAt: isoReq(row.updatedAt),
      })),
    };
  }
  return catalogCache.rows;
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

async function loadRows(client: Tx): Promise<DatabaseShape> {
  const db = emptyDatabase();
  const [
    organizations,
    stores,
    branches,
    terminals,
    users,
    products,
    barcodes,
    branchStock,
    shifts,
    receipts,
    receiptItems,
    cashOps,
    queues,
    stockMoves,
    syncEvents,
    subscriptions,
    invoices,
    consents,
    emailOtps,
    masterCatalog,
    tariffPlans,
  ] = await Promise.all([
    client.organization.findMany(),
    client.store.findMany(),
    client.branch.findMany(),
    client.terminal.findMany(),
    client.user.findMany(),
    client.product.findMany(),
    client.productBarcode.findMany(),
    client.branchStock.findMany(),
    client.shift.findMany(),
    client.receipt.findMany(),
    client.receiptItem.findMany(),
    client.cashOp.findMany(),
    client.heldQueue.findMany(),
    client.stockMovement.findMany(),
    // содержимое старых событий кассы никому не нужно, только их ключи
    client.syncEvent.findMany({ omit: { payloadJson: true } }),
    client.subscription.findMany(),
    client.billingPayment.findMany(),
    client.consentRecord.findMany(),
    client.emailOtp.findMany({ orderBy: { createdAt: "desc" } }),
    loadMasterCatalog(client),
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
  db.stores = stores.map((row) => ({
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
    createdAt: isoReq(row.createdAt),
  }));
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
  db.terminals = terminals.map((row) => ({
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
  }));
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
    costPriceAmd: row.costPriceAmd,
    stockQty: num(row.stockQty),
    minStockQty: num(row.minStockQty),
    weightPlu: row.weightPlu,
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
    expectedCashAmd: row.expectedCashAmd,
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
    totalAmd: row.totalAmd,
    cashAmd: row.cashAmd,
    cardAmd: row.cardAmd,
    idramAmd: row.idramAmd,
    useExtPOS: row.useExtPOS,
    hdmCrn: row.hdmCrn,
    hdmRseq: row.hdmRseq,
    hdmFiscal: row.hdmFiscal,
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
        discountAmd: item.discountAmd,
        lineTotalAmd: item.lineTotalAmd,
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
    costPriceAmd: row.costPriceAmd,
    note: row.note,
    counterpartBranchId: row.counterpartBranchId,
    createdAt: isoReq(row.createdAt),
  }));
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
    status: row.status,
    method: row.method,
    idramTransId: row.idramTransId,
    createdAt: isoReq(row.createdAt),
    paidAt: iso(row.paidAt),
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
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    featuresJson: jsonObj(row.featuresJson) ?? {},
    createdAt: isoReq(row.createdAt),
    updatedAt: isoReq(row.updatedAt),
  }));

  return db;
}

export async function loadDatabaseFromPrisma(client: Tx = getPrismaClient()): Promise<DatabaseShape> {
  return ensureChainShape(normalizeDatabase(await loadRows(client)));
}

type Table = Exclude<keyof DatabaseShape, "version">;

/** Порядок записи: сначала те, на кого ссылаются. Удаление идёт в обратном порядке. */
const TABLES = [
  "organizations", "stores", "branches", "terminals", "users", "products", "branchStock", "shifts", "receipts", "cashOps", "queues",
  "stockMoves", "syncEvents", "subscriptions", "invoices", "consents", "emailOtps", "masterCatalog", "tariffPlans",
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
 * Читает базу, выполняет изменение и записывает только то, что изменилось.
 * Раньше на каждую продажу переписывались все строки всех магазинов.
 */
export async function mutatePrismaDatabase<T>(fn: (db: DatabaseShape) => T): Promise<{ result: T; db: DatabaseShape }> {
  let catalogTouched = false;
  const done = await withPrismaTransaction(async (tx) => {
    const rows = await loadRows(tx);
    const before = fingerprint(rows);
    const db = ensureChainShape(normalizeDatabase(rows));
    const result = fn(db);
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
        createdAt: new Date(row.createdAt),
      },
      update: {
        code: row.code || row.publicId,
        publicId: row.publicId || row.code,
        name: row.name,
        address: row.address,
        taxRegime: row.taxRegime,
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
    stockQty: row.stockQty,
    minStockQty: row.minStockQty,
    weightPlu: row.weightPlu,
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
        status: row.status,
        method: row.method,
        idramTransId: row.idramTransId,
        createdAt: new Date(row.createdAt),
        paidAt: row.paidAt ? new Date(row.paidAt) : null,
      },
      update: {
        status: row.status,
        idramTransId: row.idramTransId,
        paidAt: row.paidAt ? new Date(row.paidAt) : null,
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
    updatedAt: new Date(row.updatedAt),
  });
  for (const rows of chunks(snapshot.masterCatalog.filter((row) => !before.masterCatalog.has(row.id)))) {
    await client.masterCatalogItem.createMany({ data: rows.map((row) => ({ id: row.id, ...catalogData(row) })) });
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
        isActive: row.isActive,
        sortOrder: row.sortOrder,
        featuresJson: row.featuresJson as Prisma.InputJsonValue,
      },
    });
  }
}

export async function withPrismaTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const prisma = getPrismaClient();
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(872341)`;
      return fn(tx);
    },
    { timeout: 60000, maxWait: 15000 }
  );
}

export async function resetPrismaStore(): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.$transaction([
    prisma.receiptItem.deleteMany(),
    prisma.receipt.deleteMany(),
    prisma.cashOp.deleteMany(),
    prisma.heldQueue.deleteMany(),
    prisma.stockMovement.deleteMany(),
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
