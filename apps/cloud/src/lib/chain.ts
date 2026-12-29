import { type PlanId } from "./legal-config";
import { LICENSE_ERRORS } from "./license-errors";
import { newId, newPublicId, newSyncToken, nowIso } from "./ids";
import { limitsForStore, normalizeDatabase } from "./normalize";
import type {
  Branch,
  BranchFilter,
  BranchStock,
  DatabaseShape,
  Product,
  Store,
  Terminal,
} from "./types";

export class ChainError extends Error {
  status: number;
  messageHy: string;
  messageRu: string;
  constructor(code: string, status: number, messageHy: string, messageRu: string) {
    super(code);
    this.status = status;
    this.messageHy = messageHy;
    this.messageRu = messageRu;
  }
}

export function ensureChainShape(db: DatabaseShape): DatabaseShape {
  normalizeDatabase(db);
  db.branches ??= [];
  db.branchStock ??= [];
  const productsByStore = new Map<string, Product[]>();
  for (const product of db.products) {
    const list = productsByStore.get(product.storeId);
    if (list) list.push(product);
    else productsByStore.set(product.storeId, [product]);
  }
  const branchesByStore = new Map<string, Branch[]>();
  for (const branch of db.branches) {
    const list = branchesByStore.get(branch.storeId);
    if (list) list.push(branch);
    else branchesByStore.set(branch.storeId, [branch]);
  }
  const terminalsByStore = new Map<string, Terminal[]>();
  for (const terminal of db.terminals) {
    const list = terminalsByStore.get(terminal.storeId);
    if (list) list.push(terminal);
    else terminalsByStore.set(terminal.storeId, [terminal]);
  }
  for (const store of db.stores) {
    if (!store.publicId) store.publicId = newPublicId("ST");
    const storeBranches = branchesByStore.get(store.id) ?? [];
    let branch = storeBranches.find((b) => b.isDefault) ?? storeBranches[0];
    if (!branch) {
      const branchCode = newPublicId("BR");
      branch = {
        id: newId(),
        publicId: branchCode,
        code: branchCode,
        storeId: store.id,
        name: store.name,
        address: store.address || "ՀՀ",
        phone: null,
        hdmHost: null,
        hdmPort: 1025,
        hdmCrn: null,
        useExtPOS: false,
        hdmUseExtPOS: false,
        isDefault: true,
        createdAt: store.createdAt,
      };
      db.branches.push(branch);
      storeBranches.push(branch);
    }
    if (!branch.publicId) branch.publicId = newPublicId("BR");
    for (const terminal of terminalsByStore.get(store.id) ?? []) {
      if (!terminal.publicId) terminal.publicId = newPublicId("TM");
      if (!terminal.branchId) terminal.branchId = branch.id;
      if (!terminal.bindToken) terminal.bindToken = newSyncToken();
      if (terminal.deviceId === undefined) terminal.deviceId = null;
      if (terminal.boundAt === undefined) terminal.boundAt = null;
      if (terminal.lastSeenAt === undefined) terminal.lastSeenAt = null;
    }
    for (const product of productsByStore.get(store.id) ?? []) {
      for (const br of storeBranches) {
        if (!productStock(db, product.id).some((row) => row.branchId === br.id)) {
          const qty = br.isDefault ? product.stockQty : 0;
          db.branchStock.push({
            branchId: br.id,
            productId: product.id,
            stockQty: qty,
            quantity: qty,
            minStockQty: product.minStockQty,
            salePriceAmd: null,
            priceOverride: null,
          });
        }
      }
    }
  }
  for (const shift of db.shifts) {
    if (!shift.branchId) {
      shift.branchId = defaultBranch(db, shift.storeId)?.id ?? "";
    }
  }
  for (const receipt of db.receipts) {
    if (!receipt.branchId) {
      receipt.branchId = defaultBranch(db, receipt.storeId)?.id ?? "";
    }
  }
  for (const op of db.cashOps) {
    if (!op.branchId) op.branchId = defaultBranch(db, op.storeId)?.id ?? "";
  }
  for (const queue of db.queues) {
    if (!queue.branchId) queue.branchId = defaultBranch(db, queue.storeId)?.id ?? "";
  }
  for (const move of db.stockMoves) {
    if (!move.branchId) move.branchId = defaultBranch(db, move.storeId)?.id ?? "";
    if (move.counterpartBranchId === undefined) move.counterpartBranchId = null;
  }
  for (const delivery of db.deliveries) {
    if (!delivery.branchId) delivery.branchId = defaultBranch(db, delivery.storeId)?.id ?? "";
  }
  for (const event of db.syncEvents) {
    if (!event.branchId) event.branchId = defaultBranch(db, event.storeId)?.id ?? "";
    if (event.deviceId === undefined) event.deviceId = null;
  }
  return normalizeDatabase(db);
}

export function defaultBranch(db: DatabaseShape, storeId: string): Branch | undefined {
  return db.branches.find((b) => b.storeId === storeId && b.isDefault) ?? db.branches.find((b) => b.storeId === storeId);
}

export function listBranches(db: DatabaseShape, storeId: string): Branch[] {
  return db.branches.filter((b) => b.storeId === storeId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getBranch(db: DatabaseShape, storeId: string, branchId: string): Branch | undefined {
  return db.branches.find((b) => b.storeId === storeId && (b.id === branchId || b.publicId === branchId));
}

export function resolveBranchFilter(db: DatabaseShape, storeId: string, raw?: string | null): BranchFilter {
  if (!raw || raw === "all") return raw === "all" ? "all" : defaultBranch(db, storeId)?.id ?? "all";
  const branch = getBranch(db, storeId, raw);
  return branch?.id ?? defaultBranch(db, storeId)?.id ?? "all";
}

export function operationalBranchId(db: DatabaseShape, storeId: string, raw?: string | null): string {
  const filter = resolveBranchFilter(db, storeId, raw && raw !== "all" ? raw : null);
  if (filter !== "all") return filter;
  const fallback = defaultBranch(db, storeId);
  if (!fallback) throw new ChainError("branch_required", 400, LICENSE_ERRORS.branch_required.hy, LICENSE_ERRORS.branch_required.ru);
  return fallback.id;
}

/** Остатки по товару. Строки только добавляются, поэтому указатель догоняет список, а не строится заново. */
const stockIndexes = new WeakMap<BranchStock[], { size: number; byProduct: Map<string, BranchStock[]> }>();

export function productStock(db: DatabaseShape, productId: string): BranchStock[] {
  let index = stockIndexes.get(db.branchStock);
  if (!index || index.size > db.branchStock.length) {
    index = { size: 0, byProduct: new Map() };
    stockIndexes.set(db.branchStock, index);
  }
  for (; index.size < db.branchStock.length; index.size++) {
    const row = db.branchStock[index.size]!;
    const rows = index.byProduct.get(row.productId);
    if (rows) rows.push(row);
    else index.byProduct.set(row.productId, [row]);
  }
  return index.byProduct.get(productId) ?? [];
}

export function stockRow(db: DatabaseShape, branchId: string, productId: string): BranchStock {
  let row = productStock(db, productId).find((s) => s.branchId === branchId);
  if (!row) {
    row = { branchId, productId, stockQty: 0, quantity: 0, minStockQty: 0, salePriceAmd: null, priceOverride: null };
    db.branchStock.push(row);
  }
  return row;
}

export function overlayProduct(db: DatabaseShape, product: Product, branchFilter: BranchFilter): Product {
  if (branchFilter === "all") {
    const rows = productStock(db, product.id);
    const stockQty = rows.reduce((sum, row) => sum + row.stockQty, 0);
    const minStockQty = rows.reduce((sum, row) => sum + row.minStockQty, 0);
    return { ...product, stockQty, minStockQty };
  }
  const row = stockRow(db, branchFilter, product.id);
  return {
    ...product,
    stockQty: row.stockQty,
    minStockQty: row.minStockQty,
    salePriceAmd: row.salePriceAmd ?? product.salePriceAmd,
  };
}

export function seedBranchStockForProduct(db: DatabaseShape, storeId: string, product: Product, initialBranchId?: string): void {
  for (const branch of db.branches.filter((b) => b.storeId === storeId)) {
    if (productStock(db, product.id).some((s) => s.branchId === branch.id)) continue;
    const qty = initialBranchId ? (branch.id === initialBranchId ? product.stockQty : 0) : branch.isDefault ? product.stockQty : 0;
    db.branchStock.push({
      branchId: branch.id,
      productId: product.id,
      stockQty: qty,
      quantity: qty,
      minStockQty: product.minStockQty,
      salePriceAmd: null,
      priceOverride: null,
    });
  }
}

export function seedStockForNewBranch(db: DatabaseShape, storeId: string, branchId: string): void {
  for (const product of db.products.filter((p) => p.storeId === storeId && p.isActive)) {
    if (productStock(db, product.id).some((s) => s.branchId === branchId)) continue;
    db.branchStock.push({
      branchId,
      productId: product.id,
      stockQty: 0,
      quantity: 0,
      minStockQty: product.minStockQty,
      salePriceAmd: null,
      priceOverride: null,
    });
  }
}

export function syncCatalogStockMirror(db: DatabaseShape, product: Product): void {
  const storeBranches = new Set(db.branches.filter((b) => b.storeId === product.storeId).map((b) => b.id));
  const rows = productStock(db, product.id);
  product.stockQty = rows.filter((s) => storeBranches.has(s.branchId)).reduce((sum, s) => sum + s.stockQty, 0);
  for (const row of rows) {
    row.quantity = row.stockQty;
  }
}

export function activeBoundTerminals(db: DatabaseShape, storeId: string): Terminal[] {
  return db.terminals.filter((t) => t.storeId === storeId && Boolean(t.deviceId));
}

export function planForStore(db: DatabaseShape, storeId: string): PlanId {
  const store = db.stores.find((s) => s.id === storeId);
  const sub = store ? db.subscriptions.find((s) => s.organizationId === store.organizationId) : undefined;
  return sub?.planId ?? "start";
}

export function createDefaultChain(
  db: DatabaseShape,
  store: Store,
  input: { defaultDep: number; createdAt: string }
): { branch: Branch; terminal: Terminal } {
  const branchCode = newPublicId("BR");
  const terminalCode = newPublicId("TM");
  const branch: Branch = {
    id: newId(),
    publicId: branchCode,
    code: branchCode,
    storeId: store.id,
    name: store.name,
    address: store.address || "ՀՀ",
    phone: null,
    hdmHost: "192.168.1.50",
    hdmPort: 1025,
    hdmCrn: null,
    useExtPOS: false,
    hdmUseExtPOS: false,
    isDefault: true,
    createdAt: input.createdAt,
  };
  const terminal: Terminal = {
    id: newId(),
    publicId: terminalCode,
    code: terminalCode,
    storeId: store.id,
    branchId: branch.id,
    name: "Till 1",
    bindToken: newSyncToken(),
    deviceId: null,
    status: "unbound",
    boundAt: null,
    lastSeenAt: null,
    lastSyncAt: null,
    hdmHost: "192.168.1.50",
    hdmPort: 1025,
    hdmCrn: null,
    useExtPOS: false,
    scannerEnabled: true,
    scalesEnabled: true,
    printerHost: null,
    printerPort: 9100,
    hdmConfig: { hdmHost: "192.168.1.50", hdmPort: 1025, useExtPOS: false },
    createdAt: input.createdAt,
  };
  db.branches.push(branch);
  db.terminals.push(terminal);
  void input.defaultDep;
  return { branch, terminal };
}

export function assertBranchCapacity(db: DatabaseShape, storeId: string): void {
  const { maxBranches: limit } = limitsForStore(db, storeId);
  if (listBranches(db, storeId).length >= limit) {
    throw new ChainError(
      "branch_limit",
      409,
      `Այս սակագնով թույլատրվում է առավելագույնը ${limit} մասնաճյուղ։`,
      `На этом тарифе допускается не более ${limit} филиалов.`
    );
  }
}

export function assertTerminalCapacity(db: DatabaseShape, storeId: string): void {
  const { maxTerminals: limit } = limitsForStore(db, storeId);
  if (db.terminals.filter((t) => t.storeId === storeId).length >= limit) {
    throw new ChainError(
      "seat_limit",
      409,
      LICENSE_ERRORS.seat_limit.hy,
      LICENSE_ERRORS.seat_limit.ru
    );
  }
}

export function bindDeviceToSeat(
  db: DatabaseShape,
  input: { storeId: string; deviceId: string; branchId: string; terminalId?: string; terminalToken?: string }
): Terminal {
  if (!input.deviceId.trim()) {
    throw new ChainError("device_required", 400, LICENSE_ERRORS.device_required.hy, LICENSE_ERRORS.device_required.ru);
  }
  const branch = getBranch(db, input.storeId, input.branchId);
  if (!branch) {
    throw new ChainError("branch_required", 400, LICENSE_ERRORS.branch_required.hy, LICENSE_ERRORS.branch_required.ru);
  }

  const already = db.terminals.find((t) => t.storeId === input.storeId && t.deviceId === input.deviceId);
  if (already) {
    if (already.branchId !== branch.id) {
      already.branchId = branch.id;
    }
    already.lastSeenAt = nowIso();
    return already;
  }

  let terminal: Terminal | undefined;
  if (input.terminalToken) {
    terminal = db.terminals.find((t) => t.storeId === input.storeId && t.bindToken === input.terminalToken);
  } else if (input.terminalId) {
    terminal = db.terminals.find((t) => t.storeId === input.storeId && (t.id === input.terminalId || t.publicId === input.terminalId));
  } else {
    terminal =
      db.terminals.find((t) => t.storeId === input.storeId && t.branchId === branch.id && !t.deviceId) ??
      db.terminals.find((t) => t.storeId === input.storeId && t.branchId === branch.id);
  }

  const limit = limitsForStore(db, input.storeId).maxTerminals;
  const active = activeBoundTerminals(db, input.storeId);

  if (terminal?.deviceId && terminal.deviceId !== input.deviceId) {
    // программа сама называет единственную кассу магазина, поэтому занятая касса ещё не отказ: есть оплаченное место, даём его
    if (input.terminalToken || (input.terminalId && active.length >= limit)) {
      throw new ChainError("terminal_bound", 409, LICENSE_ERRORS.terminal_bound.hy, LICENSE_ERRORS.terminal_bound.ru);
    }
    if (active.length >= limit) {
      throw new ChainError("seat_limit", 409, LICENSE_ERRORS.seat_limit.hy, LICENSE_ERRORS.seat_limit.ru);
    }
    terminal = db.terminals.find((t) => t.storeId === input.storeId && t.branchId === branch.id && !t.deviceId);
  }

  if (!terminal) {
    if (active.length >= limit) {
      throw new ChainError("seat_limit", 409, LICENSE_ERRORS.seat_limit.hy, LICENSE_ERRORS.seat_limit.ru);
    }
    assertTerminalCapacity(db, input.storeId);
    const code = newPublicId("TM");
    terminal = {
      id: newId(),
      publicId: code,
      code,
      storeId: input.storeId,
      branchId: branch.id,
      name: `Till ${db.terminals.filter((t) => t.storeId === input.storeId).length + 1}`,
      bindToken: newSyncToken(),
      deviceId: null,
      status: "unbound",
      boundAt: null,
      lastSeenAt: null,
      lastSyncAt: null,
      hdmHost: branch.hdmHost,
      hdmPort: branch.hdmPort,
      hdmCrn: branch.hdmCrn,
      useExtPOS: branch.useExtPOS,
      scannerEnabled: true,
      scalesEnabled: true,
      printerHost: null,
      printerPort: 9100,
      hdmConfig: { hdmHost: branch.hdmHost, hdmPort: branch.hdmPort, hdmCrn: branch.hdmCrn, useExtPOS: branch.useExtPOS },
      createdAt: nowIso(),
    };
    db.terminals.push(terminal);
  }

  if (!terminal.deviceId && active.length >= limit) {
    throw new ChainError("seat_limit", 409, LICENSE_ERRORS.seat_limit.hy, LICENSE_ERRORS.seat_limit.ru);
  }

  terminal.branchId = branch.id;
  terminal.deviceId = input.deviceId;
  terminal.status = "bound";
  terminal.boundAt = nowIso();
  terminal.lastSeenAt = terminal.boundAt;
  terminal.lastSyncAt = terminal.boundAt;
  return terminal;
}

export function unlinkTerminalSeat(db: DatabaseShape, storeId: string, terminalId: string): Terminal {
  const terminal = db.terminals.find((t) => t.storeId === storeId && (t.id === terminalId || t.publicId === terminalId));
  if (!terminal) {
    throw new ChainError("not_found", 404, "Դրամարկղը չի գտնվել", "Касса не найдена");
  }
  terminal.deviceId = null;
  terminal.status = "unbound";
  terminal.boundAt = null;
  terminal.lastSeenAt = null;
  terminal.lastSyncAt = null;
  terminal.bindToken = newSyncToken();
  return terminal;
}

export function requireBoundDevice(
  db: DatabaseShape,
  storeId: string,
  deviceId: string | null | undefined,
  branchId?: string | null
): Terminal {
  if (!deviceId) {
    throw new ChainError("device_required", 400, LICENSE_ERRORS.device_required.hy, LICENSE_ERRORS.device_required.ru);
  }
  const terminal = db.terminals.find((t) => t.storeId === storeId && t.deviceId === deviceId);
  if (!terminal) {
    throw new ChainError("terminal_unbound", 409, LICENSE_ERRORS.terminal_unbound.hy, LICENSE_ERRORS.terminal_unbound.ru);
  }
  if (branchId) {
    const branch = getBranch(db, storeId, branchId);
    if (branch && terminal.branchId !== branch.id) {
      throw new ChainError("branch_required", 409, LICENSE_ERRORS.branch_required.hy, LICENSE_ERRORS.branch_required.ru);
    }
  }
  terminal.lastSeenAt = nowIso();
  return terminal;
}
