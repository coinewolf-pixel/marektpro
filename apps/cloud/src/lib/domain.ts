import {
  buildReturnPayload,
  buildSalePayload,
  calculateRefundSplit,
  HdmPayloadValidationError,
} from "@marketpro/hdm-protocol";
import { matchProductByBarcode, type OutboxEvent, type Role } from "@marketpro/shared";
import { evaluateSubscription, planPrice } from "./billing";
import { isOfficialClassifierCode } from "./classifiers";
import { mutateDb, readDb } from "./file-store";
import { newId, newSyncToken, nowIso, startOfTodayIso } from "./ids";
import { LEGAL, type PlanId } from "./legal-config";
import { hashPassword, verifyPassword } from "./password";
import { demoProducts } from "./seed-products";
import type {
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
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function publicUser(user: User) {
  const { passwordHash: _, ...rest } = user;
  return rest;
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
    const terminalId = newId();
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
    db.stores.push({
      id: storeId,
      organizationId: orgId,
      name: input.storeName.trim(),
      address: null,
      defaultDep: input.defaultDep || 1,
      syncToken: newSyncToken(),
      createdAt,
    });
    db.terminals.push({
      id: terminalId,
      storeId,
      name: "Till 1",
      hdmHost: "192.168.1.50",
      hdmPort: 1025,
      hdmCrn: null,
      useExtPOS: false,
      scannerEnabled: true,
      scalesEnabled: true,
      printerHost: null,
      printerPort: 9100,
      createdAt,
    });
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
    db.products.push(...demoProducts(storeId, input.defaultDep || 1));
    return { user: publicUser(user), storeId, organizationId: orgId };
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

export function getTerminal(storeId: string): Terminal | undefined {
  return readDb().terminals.find((t) => t.storeId === storeId);
}

export function listProducts(storeId: string): Product[] {
  return readDb().products.filter((p) => p.storeId === storeId && p.isActive);
}

export function getProduct(storeId: string, id: string): Product | undefined {
  return readDb().products.find((p) => p.storeId === storeId && p.id === id);
}

export async function upsertProduct(
  storeId: string,
  input: Partial<Product> & { sku: string; nameHy: string; nameRu: string; adgCode: string }
) {
  if (!isOfficialClassifierCode(input.adgCode)) throw new DomainError("invalid_classifier");
  if (!Number.isInteger(input.dep ?? 1) || (input.dep ?? 1) <= 0) throw new DomainError("invalid_dep");
  return mutateDb((db) => {
    const existing = input.id
      ? db.products.find((p) => p.id === input.id && p.storeId === storeId)
      : db.products.find((p) => p.storeId === storeId && p.sku === input.sku);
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
      return existing;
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
    return product;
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
  input: { productId: string; type: StockMoveType; qty: number; costPriceAmd?: number | null; note?: string }
) {
  return mutateDb((db) => {
    const product = db.products.find((p) => p.id === input.productId && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    if (input.type === "receive") product.stockQty += input.qty;
    else if (input.type === "writeoff") product.stockQty -= input.qty;
    else if (input.type === "inventory") product.stockQty = input.qty;
    else throw new DomainError("invalid_move");
    if (input.costPriceAmd != null) product.costPriceAmd = input.costPriceAmd;
    product.updatedAt = nowIso();
    db.stockMoves.push({
      id: newId(),
      storeId,
      productId: product.id,
      type: input.type,
      qty: input.qty,
      costPriceAmd: input.costPriceAmd ?? null,
      note: input.note ?? null,
      createdAt: nowIso(),
    });
    return product;
  });
}

export function currentShift(storeId: string): Shift | undefined {
  return readDb().shifts.find((s) => s.storeId === storeId && !s.closedAt);
}

export async function openShift(storeId: string, cashierId: string, openingCashAmd: number) {
  return mutateDb((db) => {
    if (db.shifts.some((s) => s.storeId === storeId && !s.closedAt)) {
      throw new DomainError("shift_already_open");
    }
    const terminal = db.terminals.find((t) => t.storeId === storeId);
    const shift: Shift = {
      id: newId(),
      storeId,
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

export async function closeShift(storeId: string, closingCashAmd: number) {
  return mutateDb((db) => {
    const shift = db.shifts.find((s) => s.storeId === storeId && !s.closedAt);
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
  input: { isCashIn: boolean; amountAmd: number; description?: string; idempotencyKey?: string }
) {
  return mutateDb((db) => {
    const shift = db.shifts.find((s) => s.storeId === storeId && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
    const key = input.idempotencyKey ?? newId();
    const existing = db.cashOps.find((c) => c.idempotencyKey === key);
    if (existing) return existing;
    const op: CashOp = {
      id: newId(),
      idempotencyKey: key,
      storeId,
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

export function listShifts(storeId: string) {
  const db = readDb();
  return db.shifts
    .filter((s) => s.storeId === storeId)
    .map((s) => ({ ...s, expectedCashAmd: s.expectedCashAmd ?? expectedCash(db, s) }))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export function listReceipts(storeId: string) {
  return readDb()
    .receipts.filter((r) => r.storeId === storeId)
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

export function previewSale(storeId: string, lines: QueueLine[], payments: { cash: number; card: number; idram: number }) {
  const db = readDb();
  const terminal = db.terminals.find((t) => t.storeId === storeId);
  const items = lines.map((line, idx) => {
    const product = db.products.find((p) => p.id === line.productId && p.storeId === storeId);
    if (!product) throw new DomainError("product_missing");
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
  }
) {
  const preview = previewSale(storeId, input.lines, {
    cash: input.cashAmd,
    card: input.cardAmd,
    idram: input.idramAmd,
  });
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
    const shift = db.shifts.find((s) => s.storeId === storeId && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
    const terminal = db.terminals.find((t) => t.storeId === storeId);
    const receiptId = newId();
    const items: ReceiptItem[] = preview.items.map((item) => {
      const product = db.products.find((p) => p.id === item.product.id);
      if (product) product.stockQty -= item.qty;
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
      shiftId: shift.id,
      type: "sale",
      originalReceiptId: null,
      totalAmd: preview.total,
      cashAmd,
      cardAmd,
      idramAmd,
      useExtPOS: terminal?.useExtPOS ?? false,
      hdmCrn: terminal?.hdmCrn ?? "CLOUD-PREVIEW",
      hdmRseq: db.receipts.filter((r) => r.storeId === storeId).length + 1,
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
    const shift = db.shifts.find((s) => s.storeId === storeId && !s.closedAt);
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

    const terminal = db.terminals.find((t) => t.storeId === storeId);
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
      if (product) product.stockQty += qty;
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

export function lookupBarcode(storeId: string, barcode: string) {
  const products = listProducts(storeId);
  return matchProductByBarcode(barcode, products);
}

export function getQueues(storeId: string): HeldQueue[] {
  return readDb().queues.filter((q) => q.storeId === storeId);
}

export async function saveQueue(storeId: string, cashierId: string, slot: number, items: QueueLine[]) {
  if (slot < 1 || slot > 9) throw new DomainError("invalid_slot");
  return mutateDb((db) => {
    const existing = db.queues.find((q) => q.storeId === storeId && q.slot === slot);
    if (existing) {
      existing.items = items;
      existing.cashierId = cashierId;
      existing.updatedAt = nowIso();
      return existing;
    }
    const queue: HeldQueue = {
      id: newId(),
      storeId,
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

export function dashboard(storeId: string) {
  const db = readDb();
  const today = startOfTodayIso();
  const receipts = db.receipts.filter((r) => r.storeId === storeId && r.createdAt >= today && r.type === "sale");
  const sales = receipts.reduce((s, r) => s + r.totalAmd, 0);
  const cash = receipts.reduce((s, r) => s + r.cashAmd, 0);
  const card = receipts.reduce((s, r) => s + r.cardAmd, 0);
  const idram = receipts.reduce((s, r) => s + r.idramAmd, 0);
  const shift = db.shifts.find((s) => s.storeId === storeId && !s.closedAt) ?? null;
  const lowStock = db.products.filter((p) => p.storeId === storeId && p.isActive && p.stockQty <= p.minStockQty);
  const lastSync = db.syncEvents
    .filter((e) => e.storeId === storeId)
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
  return { sales, cash, card, idram, shift, lowStock, lastSyncAt: lastSync?.receivedAt ?? null };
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
  }
) {
  return mutateDb((db) => {
    const store = db.stores.find((s) => s.id === storeId);
    const terminal = db.terminals.find((t) => t.storeId === storeId);
    if (!store || !terminal) throw new DomainError("not_found", 404);
    if (input.name) store.name = input.name;
    if (input.address !== undefined) store.address = input.address;
    if (input.defaultDep) store.defaultDep = input.defaultDep;
    if (input.hdmHost !== undefined) terminal.hdmHost = input.hdmHost;
    if (input.hdmPort !== undefined) terminal.hdmPort = input.hdmPort;
    if (input.hdmCrn !== undefined) terminal.hdmCrn = input.hdmCrn;
    if (input.useExtPOS !== undefined) terminal.useExtPOS = input.useExtPOS;
    if (input.scannerEnabled !== undefined) terminal.scannerEnabled = input.scannerEnabled;
    if (input.scalesEnabled !== undefined) terminal.scalesEnabled = input.scalesEnabled;
    if (input.printerHost !== undefined) terminal.printerHost = input.printerHost;
    if (input.printerPort !== undefined) terminal.printerPort = input.printerPort;
    return { store, terminal };
  });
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

export async function ingestSyncEvents(storeId: string, events: OutboxEvent[]) {
  return mutateDb((db) => {
    const acceptedKeys: string[] = [];
    const duplicateKeys: string[] = [];
    for (const event of events) {
      if (!event?.idempotencyKey) continue;
      if (db.syncEvents.some((e) => e.idempotencyKey === event.idempotencyKey)) {
        duplicateKeys.push(event.idempotencyKey);
        continue;
      }
      db.syncEvents.push({
        id: event.id || newId(),
        idempotencyKey: event.idempotencyKey,
        storeId,
        terminalId: event.terminalId,
        eventType: event.eventType,
        payload: (event.payload ?? {}) as Record<string, unknown>,
        receivedAt: nowIso(),
      });
      acceptedKeys.push(event.idempotencyKey);
    }
    return { acceptedKeys, duplicateKeys };
  });
}

export function pullCatalog(storeId: string, since?: string) {
  const products = listProducts(storeId).filter((p) => !since || p.updatedAt > since);
  const store = getStore(storeId);
  const terminal = getTerminal(storeId);
  return {
    store,
    terminal: terminal
      ? { ...terminal, useExtPOS: terminal.useExtPOS }
      : null,
    products,
    serverTime: nowIso(),
  };
}

export async function importProducts(
  storeId: string,
  rows: Array<{ sku: string; nameHy: string; nameRu: string; adgCode: string; price: number; barcode?: string; unit?: string; qty?: number }>
) {
  const created = [];
  for (const row of rows) {
    const product = await upsertProduct(storeId, {
      sku: row.sku,
      nameHy: row.nameHy,
      nameRu: row.nameRu || row.nameHy,
      adgCode: row.adgCode,
      salePriceAmd: row.price,
      unit: row.unit ?? "հատ",
      barcodes: row.barcode ? [row.barcode] : [],
      stockQty: row.qty ?? 0,
      dep: getStore(storeId)?.defaultDep ?? 1,
    });
    created.push(product);
  }
  return created;
}
