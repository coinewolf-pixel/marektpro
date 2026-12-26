import {
  buildReturnPayload,
  buildSalePayload,
  calculateRefundSplit,
  HdmPayloadValidationError,
} from "@marketpro/hdm-protocol";
import { matchProductByBarcode, type OutboxEvent, type Role } from "@marketpro/shared";
import { evaluateSubscription, planPrice } from "./billing";
import {
  assertBranchCapacity,
  bindDeviceToSeat,
  ChainError,
  createDefaultChain,
  defaultBranch,
  getBranch,
  listBranches,
  operationalBranchId,
  overlayProduct,
  requireBoundDevice,
  resolveBranchFilter,
  seedBranchStockForProduct,
  seedStockForNewBranch,
  stockRow,
  syncCatalogStockMirror,
  unlinkTerminalSeat,
} from "./chain";
import { isOfficialClassifierCode } from "./classifiers";
import { mutateDb, readDb } from "./file-store";
import { newId, newPublicId, newSyncToken, nowIso, startOfTodayIso } from "./ids";
import { LEGAL, type PlanId } from "./legal-config";
import { hashPassword, verifyPassword } from "./password";
import { demoProducts } from "./seed-products";
import type {
  Branch,
  BranchFilter,
  CashOp,
  HeldQueue,
  Invoice,
  Product,
  QueueLine,
  Receipt,
  ReceiptItem,
  Shift,
  StockMoveType,
  Store,
  Subscription,
  Terminal,
  User,
} from "./types";

export class DomainError extends Error {
  status: number;
  messageHy?: string;
  messageRu?: string;
  constructor(message: string, status = 400, messageHy?: string, messageRu?: string) {
    super(message);
    this.status = status;
    this.messageHy = messageHy;
    this.messageRu = messageRu;
  }
}

function fromChain(error: unknown): never {
  if (error instanceof ChainError) {
    throw new DomainError(error.message, error.status, error.messageHy, error.messageRu);
  }
  throw error;
}

function publicUser(user: User) {
  const { passwordHash: _, ...rest } = user;
  return rest;
}

function productsFor(storeId: string, branchFilter: BranchFilter): Product[] {
  const db = readDb();
  return db.products
    .filter((p) => p.storeId === storeId && p.isActive)
    .map((p) => overlayProduct(db, p, branchFilter));
}

export async function registerStore(input: {
  storeName: string;
  ownerName: string;
  phone?: string;
  email?: string;
  password: string;
  taxRegime: "turnover" | "vat" | "micro";
  defaultDep: number;
  tin?: string;
  consent: boolean;
}) {
  if (!input.consent) throw new DomainError("consent_required");
  if (!input.phone && !input.email) throw new DomainError("login_required");
  if (!input.password || input.password.length < 6) throw new DomainError("weak_password");
  if (!input.storeName.trim()) throw new DomainError("store_required");

  return mutateDb((db) => {
    const phone = input.phone?.trim() || null;
    const email = input.email?.trim().toLowerCase() || null;
    if (phone && db.users.some((u) => u.phone === phone)) throw new DomainError("phone_taken", 409);
    if (email && db.users.some((u) => u.email === email)) throw new DomainError("email_taken", 409);

    const tin = (input.tin?.trim() || `${Date.now()}`.slice(-8)).padStart(8, "0").slice(0, 8);
    if (db.organizations.some((o) => o.tin === tin)) throw new DomainError("tin_taken", 409);

    const orgId = newId();
    const storeId = newId();
    const userId = newId();
    const createdAt = nowIso();
    const trialEndsAt = new Date(Date.now() + LEGAL.trialDays * 86400000).toISOString();

    db.organizations.push({
      id: orgId,
      name: input.storeName.trim(),
      tin,
      phone,
      email,
      address: null,
      taxRegime: input.taxRegime,
      createdAt,
    });
    const store: Store = {
      id: storeId,
      publicId: newPublicId("ST"),
      organizationId: orgId,
      name: input.storeName.trim(),
      address: null,
      defaultDep: input.defaultDep || 1,
      syncToken: newSyncToken(),
      createdAt,
    };
    db.stores.push(store);
    const { branch, terminal } = createDefaultChain(db, store, { defaultDep: input.defaultDep || 1, createdAt });
    const user: User = {
      id: userId,
      organizationId: orgId,
      storeId,
      email,
      phone,
      name: input.ownerName.trim() || input.storeName.trim(),
      role: "owner",
      passwordHash: hashPassword(input.password),
      createdAt,
    };
    db.users.push(user);
    db.subscriptions.push({
      id: newId(),
      organizationId: orgId,
      planId: "start",
      status: "trial",
      trialEndsAt,
      currentPeriodEnd: trialEndsAt,
      graceEndsAt: null,
      createdAt,
    });
    db.consents.push({
      id: newId(),
      organizationId: orgId,
      userId,
      offerAccepted: true,
      privacyAccepted: true,
      acceptedAt: createdAt,
    });
    const seeded = demoProducts(storeId, input.defaultDep || 1);
    db.products.push(...seeded);
    for (const product of seeded) seedBranchStockForProduct(db, storeId, product, branch.id);
    return {
      user: publicUser(user),
      storeId,
      organizationId: orgId,
      storePublicId: store.publicId,
      branchId: branch.id,
      branchPublicId: branch.publicId,
      terminalId: terminal.id,
      terminalPublicId: terminal.publicId,
    };
  });
}

export async function loginUser(loginId: string, password: string) {
  const db = readDb();
  const needle = loginId.trim().toLowerCase();
  const user = db.users.find(
    (u) => u.email === needle || u.phone === loginId.trim() || u.phone === needle
  );
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new DomainError("invalid_credentials", 401);
  }
  return publicUser(user);
}

export function getUserById(id: string) {
  const user = readDb().users.find((u) => u.id === id);
  return user ? publicUser(user) : null;
}

export function getStore(storeId: string): Store | undefined {
  return readDb().stores.find((s) => s.id === storeId);
}

export function getStoreByToken(token: string): Store | undefined {
  return readDb().stores.find((s) => s.syncToken === token);
}

export function getTerminal(storeId: string, branchId?: string): Terminal | undefined {
  const db = readDb();
  if (branchId) return db.terminals.find((t) => t.storeId === storeId && t.branchId === branchId);
  return db.terminals.find((t) => t.storeId === storeId);
}

export function listStoreBranches(storeId: string): Branch[] {
  return listBranches(readDb(), storeId);
}

export function listStoreTerminals(storeId: string): Terminal[] {
  return readDb().terminals.filter((t) => t.storeId === storeId);
}

export function listProducts(storeId: string, branchId?: string | null): Product[] {
  const db = readDb();
  const filter = resolveBranchFilter(db, storeId, branchId ?? "all");
  return productsFor(storeId, branchId === undefined ? defaultBranch(db, storeId)?.id ?? "all" : filter);
}

export function getProduct(storeId: string, id: string, branchId?: string | null): Product | undefined {
  return listProducts(storeId, branchId).find((p) => p.id === id);
}

export async function upsertProduct(
  storeId: string,
  input: Partial<Product> & { sku: string; nameHy: string; nameRu: string; adgCode: string },
  branchId?: string | null
) {
  if (!isOfficialClassifierCode(input.adgCode)) throw new DomainError("invalid_classifier");
  if (!Number.isInteger(input.dep ?? 1) || (input.dep ?? 1) <= 0) throw new DomainError("invalid_dep");
  return mutateDb((db) => {
    const existing = input.id
      ? db.products.find((p) => p.id === input.id && p.storeId === storeId)
      : db.products.find((p) => p.storeId === storeId && p.sku === input.sku);
    const targetBranch = operationalBranchId(db, storeId, branchId);
    if (existing) {
      existing.sku = input.sku;
      existing.nameHy = input.nameHy;
      existing.nameRu = input.nameRu;
      existing.adgCode = input.adgCode;
      existing.dep = input.dep ?? existing.dep;
      existing.unit = input.unit ?? existing.unit;
      existing.salePriceAmd = input.salePriceAmd ?? existing.salePriceAmd;
      if (input.costPriceAmd !== undefined) existing.costPriceAmd = input.costPriceAmd;
      existing.minStockQty = input.minStockQty ?? existing.minStockQty;
      existing.weightPlu = input.weightPlu ?? existing.weightPlu;
      if (input.barcodes) existing.barcodes = input.barcodes;
      existing.updatedAt = nowIso();
      const row = stockRow(db, targetBranch, existing.id);
      if (input.minStockQty !== undefined) row.minStockQty = input.minStockQty;
      if (input.salePriceAmd !== undefined && branchId && branchId !== "all") {
        row.salePriceAmd = input.salePriceAmd;
      }
      seedBranchStockForProduct(db, storeId, existing);
      syncCatalogStockMirror(db, existing);
      return overlayProduct(db, existing, targetBranch);
    }
    const product: Product = {
      id: newId(),
      storeId,
      sku: input.sku,
      nameHy: input.nameHy,
      nameRu: input.nameRu,
      adgCode: input.adgCode,
      dep: input.dep ?? 1,
      unit: input.unit ?? "հատ",
      salePriceAmd: input.salePriceAmd ?? 0,
      costPriceAmd: input.costPriceAmd ?? null,
      stockQty: input.stockQty ?? 0,
      minStockQty: input.minStockQty ?? 0,
      weightPlu: input.weightPlu ?? null,
      isActive: true,
      barcodes: input.barcodes ?? [],
      updatedAt: nowIso(),
    };
    db.products.push(product);
    seedBranchStockForProduct(db, storeId, product, targetBranch);
    syncCatalogStockMirror(db, product);
    return overlayProduct(db, product, targetBranch);
  });
}

export async function deleteProduct(storeId: string, id: string) {
  return mutateDb((db) => {
    const product = db.products.find((p) => p.id === id && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    product.isActive = false;
    product.updatedAt = nowIso();
    return { ok: true };
  });
}

export async function applyStockMove(
  storeId: string,
  input: { productId: string; type: StockMoveType; qty: number; costPriceAmd?: number | null; note?: string; branchId?: string | null }
) {
  return mutateDb((db) => {
    const product = db.products.find((p) => p.id === input.productId && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    const branchId = operationalBranchId(db, storeId, input.branchId);
    const row = stockRow(db, branchId, product.id);
    if (input.type === "receive") row.stockQty += input.qty;
    else if (input.type === "writeoff") row.stockQty -= input.qty;
    else if (input.type === "inventory") row.stockQty = input.qty;
    else throw new DomainError("invalid_move");
    if (input.costPriceAmd != null) product.costPriceAmd = input.costPriceAmd;
    product.updatedAt = nowIso();
    syncCatalogStockMirror(db, product);
    db.stockMoves.push({
      id: newId(),
      storeId,
      branchId,
      productId: product.id,
      type: input.type,
      qty: input.qty,
      costPriceAmd: input.costPriceAmd ?? null,
      note: input.note ?? null,
      counterpartBranchId: null,
      createdAt: nowIso(),
    });
    return overlayProduct(db, product, branchId);
  });
}

export async function transferStock(
  storeId: string,
  input: { productId: string; fromBranchId: string; toBranchId: string; qty: number; note?: string }
) {
  if (input.qty <= 0) throw new DomainError("invalid_move");
  return mutateDb((db) => {
    const product = db.products.find((p) => p.id === input.productId && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    const from = getBranch(db, storeId, input.fromBranchId);
    const to = getBranch(db, storeId, input.toBranchId);
    if (!from || !to) throw new DomainError("not_found", 404);
    if (from.id === to.id) throw new DomainError("invalid_move");
    const source = stockRow(db, from.id, product.id);
    const dest = stockRow(db, to.id, product.id);
    if (source.stockQty < input.qty) {
      throw new DomainError(
        "insufficient_stock",
        409,
        "Մասնաճյուղում բավարար մնացորդ չկա տեղափոխման համար",
        "На филиале недостаточно остатка для перемещения"
      );
    }
    source.stockQty -= input.qty;
    dest.stockQty += input.qty;
    product.updatedAt = nowIso();
    syncCatalogStockMirror(db, product);
    const createdAt = nowIso();
    db.stockMoves.push({
      id: newId(),
      storeId,
      branchId: from.id,
      productId: product.id,
      type: "transfer_out",
      qty: input.qty,
      costPriceAmd: product.costPriceAmd,
      note: input.note ?? null,
      counterpartBranchId: to.id,
      createdAt,
    });
    db.stockMoves.push({
      id: newId(),
      storeId,
      branchId: to.id,
      productId: product.id,
      type: "transfer_in",
      qty: input.qty,
      costPriceAmd: product.costPriceAmd,
      note: input.note ?? null,
      counterpartBranchId: from.id,
      createdAt,
    });
    return {
      product: overlayProduct(db, product, from.id),
      fromQty: source.stockQty,
      toQty: dest.stockQty,
    };
  });
}

export async function createBranch(
  storeId: string,
  input: { name: string; address: string; phone?: string; hdmHost?: string; hdmPort?: number }
) {
  if (!input.name.trim() || !input.address.trim()) throw new DomainError("branch_required");
  return mutateDb((db) => {
    try {
      assertBranchCapacity(db, storeId);
    } catch (error) {
      fromChain(error);
    }
    const createdAt = nowIso();
    const branch: Branch = {
      id: newId(),
      publicId: newPublicId("BR"),
      storeId,
      name: input.name.trim(),
      address: input.address.trim(),
      phone: input.phone?.trim() || null,
      hdmHost: input.hdmHost?.trim() || null,
      hdmPort: input.hdmPort ?? 1025,
      hdmCrn: null,
      useExtPOS: false,
      isDefault: false,
      createdAt,
    };
    db.branches.push(branch);
    seedStockForNewBranch(db, storeId, branch.id);
    const terminal: Terminal = {
      id: newId(),
      publicId: newPublicId("TM"),
      storeId,
      branchId: branch.id,
      name: `${branch.name} · Till`,
      bindToken: newSyncToken(),
      deviceId: null,
      boundAt: null,
      lastSeenAt: null,
      hdmHost: branch.hdmHost,
      hdmPort: branch.hdmPort,
      hdmCrn: null,
      useExtPOS: false,
      scannerEnabled: true,
      scalesEnabled: true,
      printerHost: null,
      printerPort: 9100,
      createdAt,
    };
    db.terminals.push(terminal);
    return { branch, terminal };
  });
}

export async function updateBranch(
  storeId: string,
  branchId: string,
  input: Partial<Pick<Branch, "name" | "address" | "phone" | "hdmHost" | "hdmPort" | "hdmCrn" | "useExtPOS">>
) {
  return mutateDb((db) => {
    const branch = getBranch(db, storeId, branchId);
    if (!branch) throw new DomainError("not_found", 404);
    if (input.name) branch.name = input.name;
    if (input.address) branch.address = input.address;
    if (input.phone !== undefined) branch.phone = input.phone;
    if (input.hdmHost !== undefined) branch.hdmHost = input.hdmHost;
    if (input.hdmPort !== undefined) branch.hdmPort = input.hdmPort;
    if (input.hdmCrn !== undefined) branch.hdmCrn = input.hdmCrn;
    if (input.useExtPOS !== undefined) branch.useExtPOS = input.useExtPOS;
    const terminal = db.terminals.find((t) => t.branchId === branch.id);
    if (terminal) {
      if (input.hdmHost !== undefined) terminal.hdmHost = input.hdmHost;
      if (input.hdmPort !== undefined) terminal.hdmPort = input.hdmPort;
      if (input.hdmCrn !== undefined) terminal.hdmCrn = input.hdmCrn;
      if (input.useExtPOS !== undefined) terminal.useExtPOS = input.useExtPOS;
    }
    return branch;
  });
}

export async function setBranchPrice(storeId: string, branchId: string, productId: string, salePriceAmd: number | null) {
  return mutateDb((db) => {
    const branch = getBranch(db, storeId, branchId);
    const product = db.products.find((p) => p.id === productId && p.storeId === storeId);
    if (!branch || !product) throw new DomainError("not_found", 404);
    const row = stockRow(db, branch.id, product.id);
    row.salePriceAmd = salePriceAmd;
    product.updatedAt = nowIso();
    return overlayProduct(db, product, branch.id);
  });
}

export async function bindTerminal(input: {
  storeId: string;
  deviceId: string;
  branchId: string;
  terminalId?: string;
  terminalToken?: string;
}) {
  return mutateDb((db) => {
    try {
      return bindDeviceToSeat(db, input);
    } catch (error) {
      fromChain(error);
    }
  });
}

export async function unlinkTerminal(storeId: string, terminalId: string) {
  return mutateDb((db) => {
    try {
      return unlinkTerminalSeat(db, storeId, terminalId);
    } catch (error) {
      fromChain(error);
    }
  });
}

export function currentShift(storeId: string, branchId?: string | null): Shift | undefined {
  const db = readDb();
  const filter = resolveBranchFilter(db, storeId, branchId);
  if (filter === "all") return db.shifts.find((s) => s.storeId === storeId && !s.closedAt);
  return db.shifts.find((s) => s.storeId === storeId && s.branchId === filter && !s.closedAt);
}

export async function openShift(storeId: string, cashierId: string, openingCashAmd: number, branchId?: string | null) {
  return mutateDb((db) => {
    const target = operationalBranchId(db, storeId, branchId);
    if (db.shifts.some((s) => s.storeId === storeId && s.branchId === target && !s.closedAt)) {
      throw new DomainError("shift_already_open");
    }
    const terminal = db.terminals.find((t) => t.storeId === storeId && t.branchId === target) ?? db.terminals.find((t) => t.storeId === storeId);
    const shift: Shift = {
      id: newId(),
      storeId,
      branchId: target,
      terminalId: terminal?.id ?? "till-1",
      cashierId,
      openedAt: nowIso(),
      closedAt: null,
      openingCashAmd,
      closingCashAmd: null,
      expectedCashAmd: null,
      zReportFiscal: null,
    };
    db.shifts.push(shift);
    return shift;
  });
}

function expectedCash(db: ReturnType<typeof readDb>, shift: Shift): number {
  const receipts = db.receipts.filter((r) => r.shiftId === shift.id);
  const cashSales = receipts.filter((r) => r.type === "sale").reduce((s, r) => s + r.cashAmd, 0);
  const cashReturns = receipts.filter((r) => r.type === "return").reduce((s, r) => s + r.cashAmd, 0);
  const ops = db.cashOps.filter((c) => c.shiftId === shift.id);
  const cashIn = ops.filter((c) => c.isCashIn).reduce((s, c) => s + c.amountAmd, 0);
  const cashOut = ops.filter((c) => !c.isCashIn).reduce((s, c) => s + c.amountAmd, 0);
  return shift.openingCashAmd + cashSales - cashReturns + cashIn - cashOut;
}

export async function closeShift(storeId: string, closingCashAmd: number, branchId?: string | null) {
  return mutateDb((db) => {
    const target = operationalBranchId(db, storeId, branchId);
    const shift = db.shifts.find((s) => s.storeId === storeId && s.branchId === target && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
    shift.expectedCashAmd = expectedCash(db, shift);
    shift.closingCashAmd = closingCashAmd;
    shift.closedAt = nowIso();
    shift.zReportFiscal = `Z-${shift.id.slice(0, 8)}`;
    return shift;
  });
}

export async function recordCashOp(
  storeId: string,
  input: { isCashIn: boolean; amountAmd: number; description?: string; idempotencyKey?: string; branchId?: string | null }
) {
  return mutateDb((db) => {
    const target = operationalBranchId(db, storeId, input.branchId);
    const shift = db.shifts.find((s) => s.storeId === storeId && s.branchId === target && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
    const key = input.idempotencyKey ?? newId();
    const existing = db.cashOps.find((c) => c.idempotencyKey === key);
    if (existing) return existing;
    const op: CashOp = {
      id: newId(),
      idempotencyKey: key,
      storeId,
      branchId: target,
      shiftId: shift.id,
      isCashIn: input.isCashIn,
      amountAmd: input.amountAmd,
      description: input.description ?? null,
      createdAt: nowIso(),
    };
    db.cashOps.push(op);
    return op;
  });
}

export function listShifts(storeId: string, branchId?: string | null) {
  const db = readDb();
  const filter = resolveBranchFilter(db, storeId, branchId);
  return db.shifts
    .filter((s) => s.storeId === storeId && (filter === "all" || s.branchId === filter))
    .map((s) => ({ ...s, expectedCashAmd: s.expectedCashAmd ?? expectedCash(db, s) }))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export function listReceipts(storeId: string, branchId?: string | null) {
  const db = readDb();
  const filter = resolveBranchFilter(db, storeId, branchId);
  return db.receipts
    .filter((r) => r.storeId === storeId && (filter === "all" || r.branchId === filter))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getReceipt(storeId: string, id: string) {
  return readDb().receipts.find((r) => r.storeId === storeId && r.id === id);
}

function lineTotal(price: number, qty: number, discountPct: number): number {
  const gross = price * qty;
  const discount = Math.round((gross * discountPct) / 100);
  return Math.max(0, Math.round(gross - discount));
}

export function previewSale(
  storeId: string,
  lines: QueueLine[],
  payments: { cash: number; card: number; idram: number },
  branchId?: string | null
) {
  const db = readDb();
  const target = operationalBranchId(db, storeId, branchId);
  const terminal = db.terminals.find((t) => t.storeId === storeId && t.branchId === target) ?? db.terminals.find((t) => t.storeId === storeId);
  const items = lines.map((line, idx) => {
    const raw = db.products.find((p) => p.id === line.productId && p.storeId === storeId);
    if (!raw) throw new DomainError("product_missing");
    const product = overlayProduct(db, raw, target);
    const discountAmd = Math.round((product.salePriceAmd * line.qty * line.discountPct) / 100);
    return {
      dep: product.dep,
      qty: line.qty,
      price: product.salePriceAmd,
      productCode: product.sku,
      productName: product.nameHy,
      adgCode: product.adgCode,
      unit: product.unit,
      discount: line.discountPct > 0 ? line.discountPct : undefined,
      discountType: line.discountPct > 0 ? (1 as const) : undefined,
      product,
      discountAmd,
      lineTotalAmd: lineTotal(product.salePriceAmd, line.qty, line.discountPct),
      rpid: idx,
    };
  });
  const total = items.reduce((s, i) => s + i.lineTotalAmd, 0);
  try {
    const cmd = buildSalePayload({
      seq: 1,
      paidAmount: payments.cash,
      paidAmountCard: payments.card + payments.idram,
      terminalConfig: { useExtPOS: terminal?.useExtPOS ?? false },
      items: items.map((i) => ({
        dep: i.dep,
        qty: i.qty,
        price: i.price,
        productCode: i.productCode,
        productName: i.productName,
        adgCode: i.adgCode,
        unit: i.unit,
        discount: i.discount,
        discountType: i.discountType,
      })),
    });
    return { ok: true as const, total, items, payload: cmd };
  } catch (error) {
    const message = error instanceof HdmPayloadValidationError ? error.message : "invalid_receipt";
    return { ok: false as const, total, items, error: message };
  }
}

export async function completeSale(
  storeId: string,
  cashierId: string,
  input: {
    lines: QueueLine[];
    cashAmd: number;
    cardAmd: number;
    idramAmd: number;
    idempotencyKey?: string;
    branchId?: string | null;
  }
) {
  const preview = previewSale(storeId, input.lines, {
    cash: input.cashAmd,
    card: input.cardAmd,
    idram: input.idramAmd,
  }, input.branchId);
  if (!preview.ok) throw new DomainError(preview.error);
  let cashAmd = input.cashAmd;
  const cardAmd = input.cardAmd;
  const idramAmd = input.idramAmd;
  const paid = cashAmd + cardAmd + idramAmd;
  if (paid < preview.total) throw new DomainError("insufficient_payment");
  if (cashAmd + cardAmd + idramAmd > preview.total) {
    cashAmd = Math.max(0, preview.total - cardAmd - idramAmd);
  }

  return mutateDb((db) => {
    const key = input.idempotencyKey ?? newId();
    const dup = db.receipts.find((r) => r.idempotencyKey === key);
    if (dup) return dup;
    const target = operationalBranchId(db, storeId, input.branchId);
    const shift = db.shifts.find((s) => s.storeId === storeId && s.branchId === target && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
    const terminal = db.terminals.find((t) => t.storeId === storeId && t.branchId === target);
    const receiptId = newId();
    const items: ReceiptItem[] = preview.items.map((item) => {
      const product = db.products.find((p) => p.id === item.product.id);
      if (product) {
        const row = stockRow(db, target, product.id);
        row.stockQty -= item.qty;
        product.updatedAt = nowIso();
        syncCatalogStockMirror(db, product);
      }
      return {
        id: newId(),
        receiptId,
        rpid: item.rpid,
        productId: item.product.id,
        productName: item.productName,
        adgCode: item.adgCode,
        dep: item.dep,
        unit: item.unit,
        qty: item.qty,
        unitPriceAmd: item.price,
        discountAmd: item.discountAmd,
        lineTotalAmd: item.lineTotalAmd,
      };
    });
    const receipt: Receipt = {
      id: receiptId,
      idempotencyKey: key,
      storeId,
      branchId: target,
      shiftId: shift.id,
      type: "sale",
      originalReceiptId: null,
      totalAmd: preview.total,
      cashAmd,
      cardAmd,
      idramAmd,
      useExtPOS: terminal?.useExtPOS ?? false,
      hdmCrn: terminal?.hdmCrn ?? "CLOUD-PREVIEW",
      hdmRseq: db.receipts.filter((r) => r.storeId === storeId && r.branchId === target).length + 1,
      hdmFiscal: `PREVIEW-${receiptId.slice(0, 8)}`,
      createdAt: nowIso(),
      items,
    };
    db.receipts.push(receipt);
    void cashierId;
    return receipt;
  });
}

export async function returnReceipt(
  storeId: string,
  input: {
    receiptId: string;
    items?: Array<{ rpid: number; quantity: number }>;
    method?: "proportional" | "cash" | "card";
    idempotencyKey?: string;
  }
) {
  return mutateDb((db) => {
    const key = input.idempotencyKey ?? newId();
    const dup = db.receipts.find((r) => r.idempotencyKey === key);
    if (dup) return dup;
    const original = db.receipts.find((r) => r.id === input.receiptId && r.storeId === storeId && r.type === "sale");
    if (!original) throw new DomainError("not_found", 404);
    const shift = db.shifts.find((s) => s.storeId === storeId && s.branchId === original.branchId && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");

    const priorReturns = db.receipts.filter((r) => r.originalReceiptId === original.id && r.type === "return");
    const alreadyCash = priorReturns.reduce((s, r) => s + r.cashAmd, 0);
    const alreadyCard = priorReturns.reduce((s, r) => s + r.cardAmd + r.idramAmd, 0);

    const selected = input.items?.length
      ? original.items.filter((item) => input.items!.some((row) => row.rpid === item.rpid))
      : original.items;
    const refundAmount = selected.reduce((sum, item) => {
      const req = input.items?.find((row) => row.rpid === item.rpid);
      const qty = req ? req.quantity : item.qty;
      const ratio = qty / item.qty;
      return sum + Math.round(item.lineTotalAmd * ratio);
    }, 0);

    const split = calculateRefundSplit(
      {
        cashPaid: original.cashAmd,
        cardPaid: original.cardAmd + original.idramAmd,
        alreadyRefundedCash: alreadyCash,
        alreadyRefundedCard: alreadyCard,
      },
      refundAmount,
      input.method ?? "proportional"
    );

    const terminal = db.terminals.find((t) => t.storeId === storeId && t.branchId === original.branchId);
    buildReturnPayload({
      seq: 2,
      crn: original.hdmCrn || terminal?.hdmCrn || "CLOUD-PREVIEW",
      returnTicketId: original.hdmRseq || 1,
      cashAmountForReturn: split.cashAmountForReturn,
      cardAmountForReturn: split.cardAmountForReturn,
      returnItemList: selected.map((item) => ({
        rpid: item.rpid,
        quantity: input.items?.find((row) => row.rpid === item.rpid)?.quantity ?? item.qty,
      })),
    });

    const receiptId = newId();
    const items: ReceiptItem[] = selected.map((item) => {
      const qty = input.items?.find((row) => row.rpid === item.rpid)?.quantity ?? item.qty;
      const product = db.products.find((p) => p.id === item.productId);
      if (product) {
        const row = stockRow(db, original.branchId, product.id);
        row.stockQty += qty;
        product.updatedAt = nowIso();
        syncCatalogStockMirror(db, product);
      }
      const ratio = qty / item.qty;
      return {
        ...item,
        id: newId(),
        receiptId,
        qty,
        lineTotalAmd: Math.round(item.lineTotalAmd * ratio),
      };
    });

    const receipt: Receipt = {
      id: receiptId,
      idempotencyKey: key,
      storeId,
      branchId: original.branchId,
      shiftId: shift.id,
      type: "return",
      originalReceiptId: original.id,
      totalAmd: refundAmount,
      cashAmd: split.cashAmountForReturn,
      cardAmd: split.cardAmountForReturn,
      idramAmd: 0,
      useExtPOS: original.useExtPOS,
      hdmCrn: original.hdmCrn,
      hdmRseq: (original.hdmRseq ?? 0) + 1000,
      hdmFiscal: `RET-${receiptId.slice(0, 8)}`,
      createdAt: nowIso(),
      items,
    };
    db.receipts.push(receipt);
    return receipt;
  });
}

export function lookupBarcode(storeId: string, barcode: string, branchId?: string | null) {
  const products = listProducts(storeId, branchId);
  return matchProductByBarcode(barcode, products);
}

export function getQueues(storeId: string, branchId?: string | null): HeldQueue[] {
  const db = readDb();
  const target = operationalBranchId(db, storeId, branchId);
  return db.queues.filter((q) => q.storeId === storeId && q.branchId === target);
}

export async function saveQueue(storeId: string, cashierId: string, slot: number, items: QueueLine[], branchId?: string | null) {
  if (slot < 1 || slot > 9) throw new DomainError("invalid_slot");
  return mutateDb((db) => {
    const target = operationalBranchId(db, storeId, branchId);
    const existing = db.queues.find((q) => q.storeId === storeId && q.branchId === target && q.slot === slot);
    if (existing) {
      existing.items = items;
      existing.cashierId = cashierId;
      existing.updatedAt = nowIso();
      return existing;
    }
    const queue: HeldQueue = {
      id: newId(),
      storeId,
      branchId: target,
      slot,
      label: `Q${slot}`,
      cashierId,
      items,
      updatedAt: nowIso(),
    };
    db.queues.push(queue);
    return queue;
  });
}

export function dashboard(storeId: string, branchId?: string | null) {
  const db = readDb();
  const filter = resolveBranchFilter(db, storeId, branchId);
  const today = startOfTodayIso();
  const receipts = db.receipts.filter(
    (r) => r.storeId === storeId && r.createdAt >= today && r.type === "sale" && (filter === "all" || r.branchId === filter)
  );
  const sales = receipts.reduce((s, r) => s + r.totalAmd, 0);
  const cash = receipts.reduce((s, r) => s + r.cashAmd, 0);
  const card = receipts.reduce((s, r) => s + r.cardAmd, 0);
  const idram = receipts.reduce((s, r) => s + r.idramAmd, 0);
  const shift =
    filter === "all"
      ? db.shifts.find((s) => s.storeId === storeId && !s.closedAt) ?? null
      : db.shifts.find((s) => s.storeId === storeId && s.branchId === filter && !s.closedAt) ?? null;
  const lowStock = productsFor(storeId, filter).filter((p) => p.stockQty <= p.minStockQty);
  const lastSync = db.syncEvents
    .filter((e) => e.storeId === storeId && (filter === "all" || e.branchId === filter))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
  return {
    sales,
    cash,
    card,
    idram,
    shift,
    lowStock,
    lastSyncAt: lastSync?.receivedAt ?? null,
    branches: listBranches(db, storeId),
    store: db.stores.find((s) => s.id === storeId) ?? null,
    branchFilter: filter,
  };
}

export function listStaff(organizationId: string) {
  return readDb()
    .users.filter((u) => u.organizationId === organizationId)
    .map(publicUser);
}

export async function addStaff(
  organizationId: string,
  storeId: string,
  input: { name: string; phone?: string; email?: string; password: string; role: Role }
) {
  if (input.role === "owner") throw new DomainError("cannot_add_owner");
  return mutateDb((db) => {
    const phone = input.phone?.trim() || null;
    const email = input.email?.trim().toLowerCase() || null;
    if (!phone && !email) throw new DomainError("login_required");
    if (phone && db.users.some((u) => u.phone === phone)) throw new DomainError("phone_taken", 409);
    if (email && db.users.some((u) => u.email === email)) throw new DomainError("email_taken", 409);
    const user: User = {
      id: newId(),
      organizationId,
      storeId,
      email,
      phone,
      name: input.name,
      role: input.role,
      passwordHash: hashPassword(input.password),
      createdAt: nowIso(),
    };
    db.users.push(user);
    return publicUser(user);
  });
}

export async function updateSettings(
  storeId: string,
  input: {
    name?: string;
    address?: string;
    defaultDep?: number;
    hdmHost?: string;
    hdmPort?: number;
    hdmCrn?: string;
    useExtPOS?: boolean;
    scannerEnabled?: boolean;
    scalesEnabled?: boolean;
    printerHost?: string;
    printerPort?: number;
    branchId?: string;
    phone?: string;
  }
) {
  return mutateDb((db) => {
    const store = db.stores.find((s) => s.id === storeId);
    const branch = input.branchId ? getBranch(db, storeId, input.branchId) : defaultBranch(db, storeId);
    const terminal = branch
      ? db.terminals.find((t) => t.storeId === storeId && t.branchId === branch.id)
      : db.terminals.find((t) => t.storeId === storeId);
    if (!store || !terminal || !branch) throw new DomainError("not_found", 404);
    if (input.name) store.name = input.name;
    if (input.address !== undefined) {
      store.address = input.address;
      branch.address = input.address;
    }
    if (input.defaultDep) store.defaultDep = input.defaultDep;
    if (input.phone !== undefined) branch.phone = input.phone;
    if (input.hdmHost !== undefined) {
      terminal.hdmHost = input.hdmHost;
      branch.hdmHost = input.hdmHost;
    }
    if (input.hdmPort !== undefined) {
      terminal.hdmPort = input.hdmPort;
      branch.hdmPort = input.hdmPort;
    }
    if (input.hdmCrn !== undefined) {
      terminal.hdmCrn = input.hdmCrn;
      branch.hdmCrn = input.hdmCrn;
    }
    if (input.useExtPOS !== undefined) {
      terminal.useExtPOS = input.useExtPOS;
      branch.useExtPOS = input.useExtPOS;
    }
    if (input.scannerEnabled !== undefined) terminal.scannerEnabled = input.scannerEnabled;
    if (input.scalesEnabled !== undefined) terminal.scalesEnabled = input.scalesEnabled;
    if (input.printerHost !== undefined) terminal.printerHost = input.printerHost;
    if (input.printerPort !== undefined) terminal.printerPort = input.printerPort;
    return { store, branch, terminal, branches: listBranches(db, storeId), terminals: db.terminals.filter((t) => t.storeId === storeId) };
  });
}

export function getSettingsBundle(storeId: string) {
  const db = readDb();
  const store = db.stores.find((s) => s.id === storeId);
  const branch = defaultBranch(db, storeId);
  const terminal = branch ? db.terminals.find((t) => t.branchId === branch.id) : db.terminals.find((t) => t.storeId === storeId);
  return {
    store,
    branch,
    terminal,
    branches: listBranches(db, storeId),
    terminals: db.terminals.filter((t) => t.storeId === storeId),
  };
}

export function getSubscription(organizationId: string): Subscription | null {
  const sub = readDb().subscriptions.find((s) => s.organizationId === organizationId);
  return sub ? evaluateSubscription(sub) : null;
}

export async function createInvoice(organizationId: string, planId: PlanId, method: string) {
  return mutateDb((db) => {
    const invoice: Invoice = {
      id: newId(),
      organizationId,
      billNo: `MP${Date.now()}`,
      planId,
      amountAmd: planPrice(planId),
      status: "pending",
      method,
      idramTransId: null,
      createdAt: nowIso(),
      paidAt: null,
    };
    db.invoices.push(invoice);
    const sub = db.subscriptions.find((s) => s.organizationId === organizationId);
    if (sub) sub.planId = planId;
    return invoice;
  });
}

export function getInvoiceByBillNo(billNo: string) {
  return readDb().invoices.find((i) => i.billNo === billNo);
}

export async function markInvoicePaid(billNo: string, transId: string) {
  return mutateDb((db) => {
    const invoice = db.invoices.find((i) => i.billNo === billNo);
    if (!invoice) throw new DomainError("invoice_missing", 404);
    if (invoice.status === "paid") return invoice;
    invoice.status = "paid";
    invoice.idramTransId = transId;
    invoice.paidAt = nowIso();
    const sub = db.subscriptions.find((s) => s.organizationId === invoice.organizationId);
    if (sub) {
      sub.planId = invoice.planId;
      sub.status = "active";
      sub.currentPeriodEnd = new Date(Date.now() + 30 * 86400000).toISOString();
      sub.graceEndsAt = null;
    }
    return invoice;
  });
}

export function listInvoices(organizationId: string) {
  return readDb().invoices.filter((i) => i.organizationId === organizationId);
}

export async function ingestSyncEvents(
  storeId: string,
  events: OutboxEvent[],
  meta?: { deviceId?: string; branchId?: string }
) {
  return mutateDb((db) => {
    let terminal: Terminal | undefined;
    if (meta?.deviceId) {
      try {
        terminal = requireBoundDevice(db, storeId, meta.deviceId, meta.branchId);
      } catch (error) {
        fromChain(error);
      }
    }
    const acceptedKeys: string[] = [];
    const duplicateKeys: string[] = [];
    for (const event of events) {
      if (!event?.idempotencyKey) continue;
      if (db.syncEvents.some((e) => e.idempotencyKey === event.idempotencyKey)) {
        duplicateKeys.push(event.idempotencyKey);
        continue;
      }
      const branchId = terminal?.branchId ?? operationalBranchId(db, storeId, meta?.branchId);
      db.syncEvents.push({
        id: event.id || newId(),
        idempotencyKey: event.idempotencyKey,
        storeId,
        branchId,
        terminalId: terminal?.id ?? event.terminalId,
        deviceId: meta?.deviceId ?? null,
        eventType: event.eventType,
        payload: (event.payload ?? {}) as Record<string, unknown>,
        receivedAt: nowIso(),
      });
      acceptedKeys.push(event.idempotencyKey);
    }
    return { acceptedKeys, duplicateKeys };
  });
}

export function pullCatalog(storeId: string, since?: string, meta?: { deviceId?: string; branchId?: string }) {
  const db = readDb();
  let terminal: Terminal | undefined;
  if (meta?.deviceId) {
    try {
      terminal = requireBoundDevice(db, storeId, meta.deviceId, meta.branchId);
    } catch (error) {
      fromChain(error);
    }
  }
  const branchId = terminal?.branchId ?? (meta?.branchId ? operationalBranchId(db, storeId, meta.branchId) : defaultBranch(db, storeId)?.id);
  const products = listProducts(storeId, branchId).filter((p) => !since || p.updatedAt > since);
  const store = getStore(storeId);
  const branch = branchId ? getBranch(db, storeId, branchId) : defaultBranch(db, storeId);
  const resolvedTerminal = terminal ?? (branch ? db.terminals.find((t) => t.branchId === branch.id) : getTerminal(storeId));
  return {
    store,
    branch: branch ?? null,
    branches: listBranches(db, storeId),
    terminal: resolvedTerminal ? { ...resolvedTerminal, useExtPOS: resolvedTerminal.useExtPOS } : null,
    products,
    serverTime: nowIso(),
  };
}

export async function importProducts(
  storeId: string,
  rows: Array<{ sku: string; nameHy: string; nameRu: string; adgCode: string; price: number; barcode?: string; unit?: string; qty?: number }>,
  branchId?: string | null
) {
  const created = [];
  for (const row of rows) {
    const product = await upsertProduct(
      storeId,
      {
        sku: row.sku,
        nameHy: row.nameHy,
        nameRu: row.nameRu || row.nameHy,
        adgCode: row.adgCode,
        salePriceAmd: row.price,
        unit: row.unit ?? "հատ",
        barcodes: row.barcode ? [row.barcode] : [],
        stockQty: row.qty ?? 0,
        dep: getStore(storeId)?.defaultDep ?? 1,
      },
      branchId
    );
    created.push(product);
  }
  return created;
}
