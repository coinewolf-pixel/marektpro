/**
 * Real PostgreSQL persistence via Prisma. Production never falls back to a JSON file.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { ensureChainShape } from "./chain";
import { prismaEnabled } from "./db-mode";
import { newId } from "./ids";
import { normalizeDatabase, seedTariffPlans } from "./normalize";
import { getPrismaClient } from "./prisma-client";
import { emptyDatabase, type DatabaseShape, type TaxRegime } from "./types";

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

export async function loadDatabaseFromPrisma(client: Tx = getPrismaClient()): Promise<DatabaseShape> {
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
    client.syncEvent.findMany(),
    client.subscription.findMany(),
    client.billingPayment.findMany(),
    client.consentRecord.findMany(),
    client.emailOtp.findMany({ orderBy: { createdAt: "desc" } }),
    client.masterCatalogItem.findMany(),
    client.tariffPlan.findMany(),
  ]);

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
    barcodes: barcodes.filter((b) => b.productId === row.id).map((b) => b.barcode),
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
    items: receiptItems
      .filter((item) => item.receiptId === row.id)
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
    payload: jsonObj(row.payloadJson) ?? {},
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
  db.masterCatalog = masterCatalog.map((row) => ({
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
  }));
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

  return ensureChainShape(normalizeDatabase(db));
}

function barcodeOwners(db: DatabaseShape): Map<string, string> {
  const owners = new Map<string, string>();
  for (const product of db.products) {
    for (const barcode of product.barcodes) owners.set(`${product.storeId}:${barcode}`, product.id);
  }
  return owners;
}

async function deleteMissing(tx: Tx, db: DatabaseShape): Promise<void> {
  const ids = {
    organizations: db.organizations.map((r) => r.id),
    stores: db.stores.map((r) => r.id),
    branches: db.branches.map((r) => r.id),
    terminals: db.terminals.map((r) => r.id),
    users: db.users.map((r) => r.id),
    products: db.products.map((r) => r.id),
    shifts: db.shifts.map((r) => r.id),
    receipts: db.receipts.map((r) => r.id),
    cashOps: db.cashOps.map((r) => r.id),
    queues: db.queues.map((r) => r.id),
    stockMoves: db.stockMoves.map((r) => r.id),
    syncEvents: db.syncEvents.map((r) => r.id),
    subscriptions: db.subscriptions.map((r) => r.id),
    invoices: db.invoices.map((r) => r.id),
    consents: db.consents.map((r) => r.id),
    emailOtps: db.emailOtps.map((r) => r.id),
    masterCatalog: db.masterCatalog.map((r) => r.id),
    tariffPlans: db.tariffPlans.map((r) => r.id),
  };

  await tx.receiptItem.deleteMany({ where: { receiptId: { notIn: ids.receipts.length ? ids.receipts : ["__none__"] } } });
  await tx.receipt.deleteMany({ where: { id: { notIn: ids.receipts.length ? ids.receipts : ["__none__"] } } });
  await tx.cashOp.deleteMany({ where: { id: { notIn: ids.cashOps.length ? ids.cashOps : ["__none__"] } } });
  await tx.heldQueue.deleteMany({ where: { id: { notIn: ids.queues.length ? ids.queues : ["__none__"] } } });
  await tx.stockMovement.deleteMany({ where: { id: { notIn: ids.stockMoves.length ? ids.stockMoves : ["__none__"] } } });
  await tx.syncEvent.deleteMany({ where: { id: { notIn: ids.syncEvents.length ? ids.syncEvents : ["__none__"] } } });
  await tx.shift.deleteMany({ where: { id: { notIn: ids.shifts.length ? ids.shifts : ["__none__"] } } });
  const owners = barcodeOwners(db);
  const stockKeys = db.branchStock.map((row) => `${row.branchId}:${row.productId}`);
  const existingBarcodes = await tx.productBarcode.findMany();
  for (const row of existingBarcodes) {
    // код, перешедший к другому товару, освобождается до записи новых
    if (owners.get(`${row.storeId}:${row.barcode}`) !== row.productId) {
      await tx.productBarcode.delete({ where: { id: row.id } });
    }
  }
  const existingStock = await tx.branchStock.findMany();
  for (const row of existingStock) {
    if (!stockKeys.includes(`${row.branchId}:${row.productId}`)) {
      await tx.branchStock.delete({ where: { branchId_productId: { branchId: row.branchId, productId: row.productId } } });
    }
  }
  await tx.product.deleteMany({ where: { id: { notIn: ids.products.length ? ids.products : ["__none__"] } } });
  await tx.terminal.deleteMany({ where: { id: { notIn: ids.terminals.length ? ids.terminals : ["__none__"] } } });
  await tx.branch.deleteMany({ where: { id: { notIn: ids.branches.length ? ids.branches : ["__none__"] } } });
  await tx.billingPayment.deleteMany({ where: { id: { notIn: ids.invoices.length ? ids.invoices : ["__none__"] } } });
  await tx.subscription.deleteMany({ where: { id: { notIn: ids.subscriptions.length ? ids.subscriptions : ["__none__"] } } });
  await tx.consentRecord.deleteMany({ where: { id: { notIn: ids.consents.length ? ids.consents : ["__none__"] } } });
  await tx.user.deleteMany({ where: { id: { notIn: ids.users.length ? ids.users : ["__none__"] } } });
  await tx.store.deleteMany({ where: { id: { notIn: ids.stores.length ? ids.stores : ["__none__"] } } });
  await tx.organization.deleteMany({ where: { id: { notIn: ids.organizations.length ? ids.organizations : ["__none__"] } } });
  await tx.emailOtp.deleteMany({ where: { id: { notIn: ids.emailOtps.length ? ids.emailOtps : ["__none__"] } } });
  await tx.masterCatalogItem.deleteMany({ where: { id: { notIn: ids.masterCatalog.length ? ids.masterCatalog : ["__none__"] } } });
  await tx.tariffPlan.deleteMany({ where: { id: { notIn: ids.tariffPlans.length ? ids.tariffPlans : ["__none__"] } } });
}

export async function persistDatabaseToPrisma(db: DatabaseShape, client: Tx = getPrismaClient()): Promise<void> {
  const snapshot = ensureChainShape(normalizeDatabase(db));
  seedTariffPlans(snapshot);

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
  for (const row of snapshot.products) {
    await client.product.upsert({
      where: { id: row.id },
      create: {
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
        stockQty: row.stockQty,
        minStockQty: row.minStockQty,
        weightPlu: row.weightPlu,
        isActive: row.isActive,
        isQuickTile: Boolean(row.isQuickTile),
        updatedAt: new Date(row.updatedAt),
      },
      update: {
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
      },
    });
    await client.productBarcode.deleteMany({ where: { productId: row.id } });
    if (row.barcodes.length) {
      await client.productBarcode.createMany({
        data: row.barcodes.map((barcode) => ({
          id: newId(),
          storeId: row.storeId,
          barcode,
          productId: row.id,
        })),
      });
    }
  }
  for (const row of snapshot.branchStock) {
    await client.branchStock.upsert({
      where: { branchId_productId: { branchId: row.branchId, productId: row.productId } },
      create: {
        branchId: row.branchId,
        productId: row.productId,
        quantity: row.quantity ?? row.stockQty,
        stockQty: row.stockQty,
        minStockQty: row.minStockQty,
        priceOverride: row.priceOverride ?? row.salePriceAmd,
        salePriceAmd: row.salePriceAmd,
      },
      update: {
        quantity: row.quantity ?? row.stockQty,
        stockQty: row.stockQty,
        minStockQty: row.minStockQty,
        priceOverride: row.priceOverride ?? row.salePriceAmd,
        salePriceAmd: row.salePriceAmd,
      },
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
  for (const row of snapshot.stockMoves) {
    await client.stockMovement.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
        storeId: row.storeId,
        branchId: row.branchId,
        productId: row.productId,
        type: row.type,
        qty: row.qty,
        costPriceAmd: row.costPriceAmd,
        note: row.note,
        counterpartBranchId: row.counterpartBranchId,
        createdAt: new Date(row.createdAt),
      },
      update: { note: row.note },
    });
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
      update: { consumedAt: row.consumedAt ? new Date(row.consumedAt) : null },
    });
  }
  for (const row of snapshot.masterCatalog) {
    await client.masterCatalogItem.upsert({
      where: { id: row.id },
      create: {
        id: row.id,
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
      },
      update: {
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
      },
    });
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

  await deleteMissing(client, snapshot);
}

export async function withPrismaTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const prisma = getPrismaClient();
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(872341)`;
      return fn(tx);
    },
    { timeout: 30000, maxWait: 10000 }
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
