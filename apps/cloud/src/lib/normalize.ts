import { LEGAL, planBranchLimit, planSeatLimit } from "./legal-config";
import { newId, newPublicId, newSyncToken, nowIso } from "./ids";
import { applyDueRaise } from "./price-change";
import type {
  Branch,
  BranchStock,
  DatabaseShape,
  Store,
  Subscription,
  TariffPlan,
  Terminal,
  User,
} from "./types";

export const DEFAULT_TARIFF_PLANS: Array<Omit<TariffPlan, "id" | "createdAt" | "updatedAt" | "nextPriceAmd" | "nextExtraTillAmd" | "nextPriceAt">> = [
  {
    code: "start",
    nameHy: "1 խանութ, 1 դրամարկղ",
    nameRu: "1 магазин, 1 касса",
    priceAmd: 2900,
    maxBranches: 1,
    maxTerminals: 1,
    extraTillAmd: 0,
    isActive: true,
    sortOrder: 1,
    featuresJson: { shops: 1, tills: 1 },
  },
  {
    code: "pro",
    nameHy: "1 խանութ, մինչև 3 դրամարկղ",
    nameRu: "1 магазин, до 3 касс",
    priceAmd: 9900,
    maxBranches: 1,
    maxTerminals: 3,
    extraTillAmd: 2900,
    isActive: true,
    sortOrder: 2,
    featuresJson: { shops: 1, tills: 3 },
  },
  {
    code: "network",
    nameHy: "Մինչև 3 մասնաճյուղ, յուրաքանչյուրում 1 դրամարկղ",
    nameRu: "До 3 филиалов, в каждом 1 касса",
    priceAmd: 14900,
    maxBranches: 3,
    maxTerminals: 3,
    extraTillAmd: 2900,
    isActive: true,
    sortOrder: 3,
    featuresJson: { shops: 3, tills: 3 },
  },
];

export function seedTariffPlans(db: DatabaseShape): void {
  db.tariffPlans ??= [];
  const stamp = nowIso();
  for (const plan of DEFAULT_TARIFF_PLANS) {
    if (db.tariffPlans.some((row) => row.code === plan.code)) continue;
    db.tariffPlans.push({
      ...plan,
      nextPriceAmd: null,
      nextExtraTillAmd: null,
      nextPriceAt: null,
      id: newId(),
      createdAt: stamp,
      updatedAt: stamp,
    });
  }
}

export function tariffFor(db: DatabaseShape, planId: string): TariffPlan | undefined {
  seedTariffPlans(db);
  return db.tariffPlans.find((plan) => plan.code === planId);
}

type Terms = { maxBranches: number; maxTerminals: number };

/** Условия, за которые магазин уже заплатил и срок которых не вышел. */
function paidTerms(sub: Subscription | undefined, now = Date.now()): Terms | null {
  if (!sub?.paidUntil || Date.parse(sub.paidUntil) <= now) return null;
  return { maxBranches: sub.paidBranches ?? 0, maxTerminals: sub.paidTerminals ?? 0 };
}

/**
 * Запоминает условия тарифа при оплате. Тариф потом могут уменьшить, но оплаченный срок магазин работает по старым.
 * Продлил раньше срока, а тариф уже меньше: до конца старого срока остаётся старое, дальше как у всех.
 */
export function rememberPaidTerms(sub: Subscription, plan: Terms | undefined, samePlan: boolean): void {
  const old = samePlan ? paidTerms(sub) : null;
  if (!plan || (old && (old.maxBranches > plan.maxBranches || old.maxTerminals > plan.maxTerminals))) return;
  sub.paidBranches = plan.maxBranches;
  sub.paidTerminals = plan.maxTerminals;
  sub.paidUntil = sub.currentPeriodEnd;
}

export function limitsForStore(db: DatabaseShape, storeId: string): { maxBranches: number; maxTerminals: number; planId: string } {
  seedTariffPlans(db);
  const store = db.stores.find((s) => s.id === storeId);
  const sub = store ? db.subscriptions.find((s) => s.organizationId === store.organizationId) : undefined;
  const plan = tariffFor(db, sub?.planId ?? "start");
  const paid = paidTerms(sub);
  // тариф увеличили: лучше стало всем сразу
  const branches = Math.max(plan?.maxBranches ?? planBranchLimit(sub?.planId ?? "start"), paid?.maxBranches ?? 0);
  const terminals = Math.max(plan?.maxTerminals ?? sub?.seatLimit ?? planSeatLimit(sub?.planId ?? "start"), paid?.maxTerminals ?? 0);
  return {
    planId: sub?.planId ?? "start",
    maxBranches: sub?.maxBranches ?? branches,
    maxTerminals: (sub?.maxTerminals ?? terminals) + (sub?.extraTills ?? 0),
  };
}

function fillStore(store: Store): void {
  if (!store.publicId) store.publicId = store.code || newPublicId("ST");
  if (!store.code) store.code = store.publicId;
  if (!store.taxRegime) store.taxRegime = "turnover";
  store.cashierDiscountMax ??= 100;
  store.newCardPct ??= 0;
  store.takesOrders ??= null;
  if (!store.status) store.status = "active";
  if (!Array.isArray(store.industries) || store.industries.length === 0) store.industries = ["grocery"];
  if (store.allIndustries === undefined) store.allIndustries = false;
}

function fillBranch(branch: Branch): void {
  if (!branch.publicId) branch.publicId = branch.code || newPublicId("BR");
  if (!branch.code) branch.code = branch.publicId;
  if (branch.hdmUseExtPOS === undefined) branch.hdmUseExtPOS = Boolean(branch.useExtPOS);
  if (branch.useExtPOS === undefined) branch.useExtPOS = Boolean(branch.hdmUseExtPOS);
}

function fillTerminal(terminal: Terminal, fallbackBranchId: string): void {
  if (!terminal.publicId) terminal.publicId = terminal.code || newPublicId("TM");
  if (!terminal.code) terminal.code = terminal.publicId;
  if (!terminal.branchId) terminal.branchId = fallbackBranchId;
  if (!terminal.bindToken) terminal.bindToken = newSyncToken();
  if (terminal.deviceId === undefined) terminal.deviceId = null;
  if (!terminal.status) terminal.status = terminal.deviceId ? "bound" : "unbound";
  if (terminal.boundAt === undefined) terminal.boundAt = null;
  if (terminal.lastSeenAt === undefined) terminal.lastSeenAt = null;
  if (terminal.lastSyncAt === undefined) terminal.lastSyncAt = terminal.lastSeenAt;
  if (terminal.hdmConfig === undefined) {
    terminal.hdmConfig = {
      hdmHost: terminal.hdmHost,
      hdmPort: terminal.hdmPort,
      hdmCrn: terminal.hdmCrn,
      useExtPOS: terminal.useExtPOS,
    };
  }
}

function fillUser(user: User): void {
  if (user.branchId === undefined) user.branchId = null;
  if (user.terminalId === undefined) user.terminalId = null;
  if (user.googleId === undefined) user.googleId = null;
  if (user.emailVerified === undefined) user.emailVerified = Boolean(user.email);
  if (user.pinHash === undefined) user.pinHash = null;
}

function fillStock(row: BranchStock): void {
  if (row.quantity === undefined) row.quantity = row.stockQty;
  if (row.stockQty === undefined) row.stockQty = row.quantity;
  if (row.priceOverride === undefined) row.priceOverride = row.salePriceAmd;
  if (row.salePriceAmd === undefined) row.salePriceAmd = row.priceOverride;
}

function fillSubscription(sub: Subscription, storeId: string): void {
  if (!sub.storeId) sub.storeId = storeId;
  if (sub.seatLimit == null) sub.seatLimit = planSeatLimit(sub.planId);
  if (sub.maxBranches === undefined) sub.maxBranches = null;
  if (sub.maxTerminals === undefined) sub.maxTerminals = null;
  sub.extraTills ??= 0;
  sub.paidBranches ??= null;
  sub.paidTerminals ??= null;
  sub.paidUntil ??= null;
}

export function normalizeDatabase(db: DatabaseShape): DatabaseShape {
  db.organizations ??= [];
  db.stores ??= [];
  db.branches ??= [];
  db.terminals ??= [];
  db.users ??= [];
  db.products ??= [];
  db.branchStock ??= [];
  db.shifts ??= [];
  db.receipts ??= [];
  db.cashOps ??= [];
  db.queues ??= [];
  db.stockMoves ??= [];
  db.deliveries ??= [];
  db.suppliers ??= [];
  db.supplierPayments ??= [];
  db.supplierItems ??= [];
  db.expenses ??= [];
  db.moneyLines ??= [];
  db.taxQuarters ??= [];
  for (const row of db.taxQuarters) {
    row.makeKinds ??= [];
    row.makeExtraSalesAmd ??= 0;
    row.makeExtraCostsAmd ??= 0;
    row.makeCarriedAmd ??= 0;
  }
  db.actions ??= [];
  db.discountRules ??= [];
  db.customers ??= [];
  db.productBatches ??= [];
  for (const customer of db.customers ?? []) customer.creditLimitAmd ??= 0;
  db.recipes ??= [];
  db.orders ??= [];
  db.advances ??= [];
  for (const recipe of db.recipes) recipe.label ??= null;
  db.syncEvents ??= [];
  db.subscriptions ??= [];
  db.invoices ??= [];
  db.consents ??= [];
  db.emailOtps ??= [];
  db.masterCatalog ??= [];
  db.tariffPlans ??= [];
  seedTariffPlans(db);
  for (const plan of db.tariffPlans) applyDueRaise(plan);

  // магазинов может быть тысяча: ищем по спискам один раз, а не заново для каждого
  const orgById = new Map(db.organizations.map((o) => [o.id, o]));
  const subByOrg = new Map(db.subscriptions.map((s) => [s.organizationId, s]));
  const mainBranch = new Map<string, Branch>();
  for (const branch of db.branches) {
    fillBranch(branch);
    const known = mainBranch.get(branch.storeId);
    if (!known || (branch.isDefault && !known.isDefault)) mainBranch.set(branch.storeId, branch);
  }
  for (const store of db.stores) {
    fillStore(store);
    const org = orgById.get(store.organizationId);
    if (org && !store.taxRegime) store.taxRegime = org.taxRegime;
    const sub = subByOrg.get(store.organizationId);
    if (sub) fillSubscription(sub, store.id);
  }
  for (const terminal of db.terminals) fillTerminal(terminal, mainBranch.get(terminal.storeId)?.id ?? "");
  for (const user of db.users) fillUser(user);
  for (const item of db.masterCatalog) {
    if (!item.industry) item.industry = "grocery";
    if (!item.categoryHy) item.categoryHy = item.category || "";
    if (!item.categoryRu) item.categoryRu = item.category || "";
  }
  for (const product of db.products) {
    if (product.isQuickTile === undefined) product.isQuickTile = false;
  }
  for (const item of db.masterCatalog) {
    if (!item.categoryHy) item.categoryHy = item.category || "";
    if (!item.categoryRu) item.categoryRu = item.category || "";
    if (item.defaultQuickTile === undefined) item.defaultQuickTile = false;
    if (item.barcode == null) item.barcode = "";
  }
  for (const row of db.branchStock) fillStock(row);
  for (const receipt of db.receipts) {
    if (!receipt.terminalId) {
      const shift = db.shifts.find((s) => s.id === receipt.shiftId);
      receipt.terminalId = shift?.terminalId ?? db.terminals.find((t) => t.storeId === receipt.storeId)?.id ?? "till-1";
    }
  }
  for (const op of db.cashOps) {
    if (!op.terminalId) {
      const shift = db.shifts.find((s) => s.id === op.shiftId);
      op.terminalId = shift?.terminalId ?? db.terminals.find((t) => t.storeId === op.storeId)?.id ?? "till-1";
    }
  }
  for (const queue of db.queues) {
    if (!queue.terminalId) {
      queue.terminalId = db.terminals.find((t) => t.storeId === queue.storeId && t.branchId === queue.branchId)?.id ?? "till-1";
    }
  }
  for (const invoice of db.invoices) {
    if (!invoice.storeId) {
      invoice.storeId = db.stores.find((s) => s.organizationId === invoice.organizationId)?.id ?? "";
    }
  }
  void LEGAL;
  return db;
}
