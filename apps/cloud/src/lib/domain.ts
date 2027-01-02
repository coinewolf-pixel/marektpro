import { journaled, withoutJournal, type Actor } from "./audit";
import { applyAdvanceEvent, applyOrderEvent, orderIdsIn, settleOrder, takesOrders, tillOrders } from "./customer-orders";
import { customerDebts } from "./customer-debts";
import { applyCustomerEvent, tillDiscounts } from "./discounts";
import { pushBatch } from "./expiry";
import { createHash, randomInt } from "node:crypto";
import {
  buildReturnPayload,
  buildSalePayload,
  calculateRefundSplit,
  HdmPayloadValidationError,
} from "@marketpro/hdm-protocol";
import { CLOUD_FEATURE_STOCK, assignTillCodes, cleanDelivery, cleanTillCode, findReady, readyPicks, defaultStoreIndustries, deliveryTotal, discountBanned, fiscalDiscount, lineMoney, plainBarcode, matchProductByBarcode, needsTillCode, normalizeIndustries, roundMoney, roundQty, sumMoney, isRole, suggestQuickTile, tillCodeOf, type DeliveryInfo, type OutboxEvent, type Role } from "@marketpro/shared";
import { addDays, evaluateSubscription, shownInvoice } from "./billing";
import { DomainError } from "./domain-error";
import { assertStoreActive } from "./store-status";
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
  assertTerminalCapacity,
} from "./chain";
import { isOfficialClassifierCode } from "./classifiers";
import { knownBrand } from "./catalog-check";
import { contributeAnonymousCatalogInDb, ensureMasterCatalogSeeded, masterCatalogVersion } from "./master-catalog";
import { prismaEnabled } from "./db-mode";
import type { DbScope } from "./db-scope";
import { mutateDb, readDb } from "./persistence";
import { findBoundTill, findStoreByToken } from "./prisma-store";
import { shiftSums } from "./shift-sums";
import { limitsForStore, rememberPaidTerms, tariffFor } from "./normalize";
import { pushPayment, returnedFrom, type PaymentInput } from "./suppliers";
import { newId, newPublicId, newSyncToken, nowIso, startOfTodayIso } from "./ids";
import { LEGAL, type PlanId } from "./legal-config";
import type { Locale } from "./i18n";
import { PAY_MONTHS, periodDays, promoEnd, quote, yearRefund, type YearOffer, type YearRefund } from "./offer";
import { yearOffer } from "./offer-store";
import { raiseFor } from "./price-change";
import { hashPassword, verifyPassword } from "./password";
import { hashPin, isValidCashierPin } from "./pin";
import type { ImportRow } from "./product-import";
import type {
  Branch,
  BranchFilter,
  CashOp,
  DatabaseShape,
  Delivery,
  HeldQueue,
  Invoice,
  Product,
  QueueLine,
  Receipt,
  ReceiptItem,
  Shift,
  StockMove,
  StockMoveType,
  Store,
  Subscription,
  TariffPlan,
  Terminal,
  User,
} from "./types";

export { DomainError };

function fromChain(error: unknown): never {
  if (error instanceof ChainError) {
    throw new DomainError(error.message, error.status, error.messageHy, error.messageRu);
  }
  throw error;
}

function publicUser(user: User) {
  const { passwordHash: _, pinHash: __, ...rest } = user;
  return rest;
}

function desktopStaff(user: User) {
  return {
    id: user.id,
    nameHy: user.name,
    nameRu: user.name,
    role: user.role,
    pinHash: user.pinHash ?? null,
    email: user.email,
    branchId: user.branchId,
    terminalId: user.terminalId,
  };
}

const activeProducts = (db: DatabaseShape, storeId: string, branchFilter: BranchFilter): Product[] =>
  db.products.filter((p) => p.storeId === storeId && p.isActive).map((p) => overlayProduct(db, p, branchFilter));

export async function registerStore(input: {
  storeName: string;
  ownerName: string;
  phone?: string;
  email?: string;
  password?: string;
  taxRegime: "turnover" | "vat" | "micro";
  defaultDep: number;
  tin?: string;
  consent: boolean;
  industries?: string[];
  allIndustries?: boolean;
  googleId?: string | null;
  emailVerified?: boolean;
  locale?: Locale | null;
}) {
  if (!input.consent) throw new DomainError("consent_required");
  const email = input.email?.trim().toLowerCase() || "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("invalid_email");
  if (!input.googleId && (!input.password || input.password.length < 6)) throw new DomainError("weak_password");
  if (!input.storeName.trim()) throw new DomainError("store_required");

  const phone = input.phone?.trim() || null;
  // ՀՎՀՀ не обязателен. Придуманный номер мог бы совпасть с чужим настоящим и не дать ему зарегистрироваться
  const tin = input.tin?.trim() || `none-${newId()}`;
  if (input.tin?.trim() && !/^\d{8}$/.test(tin)) throw new DomainError("tin_format");
  return mutateDb({ who: { email, tin, ...(phone ? { phone } : {}), ...(input.googleId ? { googleId: input.googleId } : {}) }, consents: true }, (db) => {
    if (phone && db.users.some((u) => u.phone === phone)) throw new DomainError("phone_taken", 409);
    if (db.users.some((u) => u.email === email)) throw new DomainError("email_taken", 409);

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
    const storeCode = newPublicId("ST");
    const store: Store = {
      id: storeId,
      publicId: storeCode,
      code: storeCode,
      organizationId: orgId,
      name: input.storeName.trim(),
      address: null,
      taxRegime: input.taxRegime,
      defaultDep: input.defaultDep || 1,
      industries: normalizeIndustries(input.industries).length ? normalizeIndustries(input.industries) : defaultStoreIndustries(),
      allIndustries: Boolean(input.allIndustries),
      status: "active",
      syncToken: newSyncToken(),
      cashierDiscountMax: 0,
      newCardPct: 0,
      takesOrders: null,
      createdAt,
    };
    db.stores.push(store);
    const { branch, terminal } = createDefaultChain(db, store, { defaultDep: input.defaultDep || 1, createdAt });
    const user: User = {
      id: userId,
      organizationId: orgId,
      storeId,
      branchId: null,
      terminalId: null,
      email,
      phone,
      name: input.ownerName.trim() || input.storeName.trim(),
      role: "owner",
      passwordHash: hashPassword(input.password || `google:${input.googleId}:${newId()}`),
      pinHash: null,
      googleId: input.googleId ?? null,
      emailVerified: input.emailVerified ?? true,
      locale: input.locale ?? null,
      createdAt,
    };
    db.users.push(user);
    db.subscriptions.push({
      id: newId(),
      organizationId: orgId,
      storeId,
      planId: "start",
      status: "trial",
      seatLimit: 1,
      maxBranches: null,
      maxTerminals: null,
      extraTills: 0,
      paidBranches: null,
      paidTerminals: null,
      paidUntil: null,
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
  const needle = loginId.trim().toLowerCase();
  if (!needle || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(needle)) {
    throw new DomainError("invalid_email");
  }
  const db = await readDb({ who: { email: needle } });
  const user = db.users.find((u) => u.email === needle);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new DomainError("invalid_credentials", 401);
  }
  return publicUser(user);
}

/** Язык, на котором человеку писать письма. */
export async function rememberLocale(userId: string, locale: Locale): Promise<void> {
  if ((await getUserById(userId))?.locale === locale) return;
  await mutateDb({ who: { userId } }, (db) => {
    const user = db.users.find((u) => u.id === userId);
    if (user) user.locale = locale;
  });
}

export async function getUserById(id: string) {
  const user = (await readDb({ who: { userId: id } })).users.find((u) => u.id === id);
  return user ? publicUser(user) : null;
}

export async function getStore(storeId: string): Promise<Store | undefined> {
  return (await readDb({ store: storeId })).stores.find((s) => s.id === storeId);
}

async function storeOfToken(token: string): Promise<Store | undefined> {
  if (!token) return undefined;
  return (prismaEnabled() ? await findStoreByToken(token) : (await readDb({ who: { token } })).stores.find((s) => s.syncToken === token)) ?? undefined;
}

export async function getStoreByToken(token: string): Promise<Store | undefined> {
  const store = await storeOfToken(token);
  if (store) assertStoreActive(store);
  return store;
}

/** Это касса какого-то нашего магазина, даже если он сейчас приостановлен. */
export const isTillToken = async (token: string): Promise<boolean> => Boolean(await storeOfToken(token));

/** Проверка кассы (.exe): токен магазина + касса, привязанная именно к этому устройству. */
export async function terminalForDevice(token: string, terminalId: string, deviceId: string): Promise<Terminal | null> {
  if (!token || !terminalId || !deviceId) return null;
  if (prismaEnabled()) return findBoundTill(token, terminalId, deviceId);
  const db = await readDb({ who: { token } });
  const store = db.stores.find((s) => s.syncToken === token);
  if (!store || store.status === "suspended") return null;
  return db.terminals.find((t) => t.storeId === store.id && t.id === terminalId && t.deviceId === deviceId) ?? null;
}

export async function getTerminal(storeId: string, branchId?: string, terminalId?: string): Promise<Terminal | undefined> {
  const db = await readDb({ store: storeId });
  if (terminalId && terminalId !== "all") {
    return db.terminals.find((t) => t.storeId === storeId && (t.id === terminalId || t.publicId === terminalId));
  }
  if (branchId && branchId !== "all") return db.terminals.find((t) => t.storeId === storeId && t.branchId === branchId);
  return db.terminals.find((t) => t.storeId === storeId);
}

export async function listStoreBranches(storeId: string): Promise<Branch[]> {
  return listBranches(await readDb({ store: storeId }), storeId);
}

/** Точка магазина: выбранная или основная. */
export async function getStoreBranch(storeId: string, branchId?: string | null): Promise<string> {
  return operationalBranchId(await readDb({ store: storeId }), storeId, branchId);
}

export async function listStoreTerminals(storeId: string): Promise<Terminal[]> {
  return (await readDb({ store: storeId })).terminals.filter((t) => t.storeId === storeId);
}

/**
 * Кассы, из которых программа выбирает при входе. Все заняты другими компьютерами, но место ещё оплачено:
 * выбирать не из чего, и новое устройство без вопросов получает свою кассу (`bindDeviceToSeat`).
 */
export async function tillsForDevice(storeId: string, deviceId: string | undefined): Promise<Terminal[]> {
  const db = await readDb({ store: storeId });
  const tills = db.terminals.filter((t) => t.storeId === storeId);
  const oneBranch = db.branches.filter((b) => b.storeId === storeId).length === 1;
  const taken = tills.every((t) => t.deviceId && t.deviceId !== deviceId);
  return oneBranch && taken && tills.length < limitsForStore(db, storeId).maxTerminals ? [] : tills;
}

async function pickProducts(storeId: string, branchId: string | null | undefined, products: DbScope["products"]): Promise<Product[]> {
  const db = await readDb({ store: storeId, products });
  return withTillCodes(storeId, activeProducts(db, storeId, stockBranch(db, storeId, branchId)));
}

/** Чей остаток показываем: филиал или `all`, весь магазин. */
const stockBranch = (db: DatabaseShape, storeId: string, branchId: string | null | undefined): string =>
  branchId === undefined ? (defaultBranch(db, storeId)?.id ?? "all") : resolveBranchFilter(db, storeId, branchId ?? "all");

export async function listProducts(storeId: string, branchId?: string | null): Promise<Product[]> {
  return pickProducts(storeId, branchId, "all");
}

/** Товары кассы и филиал, чьи это остатки (`null`: весь магазин). */
export async function listTillProducts(storeId: string, branchId?: string | null): Promise<{ products: Product[]; branchId: string | null }> {
  const db = await readDb({ store: storeId, products: "all" });
  const branch = stockBranch(db, storeId, branchId);
  return { products: await withTillCodes(storeId, activeProducts(db, storeId, branch).filter((p) => !p.isMaterial)), branchId: branch === "all" ? null : branch };
}

export async function getProduct(storeId: string, id: string, branchId?: string | null): Promise<Product | undefined> {
  return (await pickProducts(storeId, branchId, { ids: [id] })).find((p) => p.id === id);
}

/**
 * У штрихкода в магазине один хозяин: второй не даст сохранить база. Код удалённого товара освобождается;
 * если код занят живым товаром, форма получает понятную ошибку, а данные кассы (`force`) забирают его себе.
 */
function claimBarcodes(db: DatabaseShape, storeId: string, ownerId: string | null, raw: string[], force: boolean): string[] {
  const codes = [...new Set(raw.map((code) => code.trim()).filter(Boolean))];
  const holders = db.products.filter((p) => p.storeId === storeId && p.id !== ownerId && p.barcodes.some((code) => codes.includes(code)));
  const busy = force ? undefined : holders.find((p) => p.isActive);
  if (busy) {
    const code = busy.barcodes.find((c) => codes.includes(c));
    throw new DomainError(
      "barcode_taken",
      409,
      `${code} շտրիխկոդն արդեն ունի «${busy.nameHy}» ապրանքը`,
      `Штрихкод ${code} уже у товара «${busy.nameRu || busy.nameHy}»`,
    );
  }
  for (const holder of holders) holder.barcodes = holder.barcodes.filter((code) => !codes.includes(code));
  return codes;
}

/** Фирма: одна строка разумной длины, что бы ни прислали. */
function cleanBrand(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

type ProductInput = Partial<Product> & {
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  industry?: string;
  category?: string;
};

/** Что нужно прочитать, чтобы сохранить товары: они сами и те, у кого заняты их артикул или штрихкод. */
function productScope(rows: Array<{ id?: string; sku?: string; barcodes?: string[]; tillCode?: string | null }>): Pick<DbScope, "products" | "catalog"> {
  const tillCodes = rows.flatMap((row) => cleanTillCode(row.tillCode) ?? []);
  const barcodes = [...new Set(rows.flatMap((row) => row.barcodes ?? []).map((code) => String(code).trim()).filter(Boolean))];
  return {
    products: { ids: rows.flatMap((row) => (row.id ? [row.id] : [])), skus: rows.flatMap((row) => (row.sku ? [row.sku] : [])), barcodes, tillCodes, weighed: tillCodes.length > 0 },
    catalog: { barcodes },
  };
}

/** Код на кассе из карточки: пусто, если его стёрли. Занятый другим товаром код назовёт этот товар. */
function claimTillCode(db: DatabaseShape, storeId: string, ownerId: string | null, raw: string | null): string | null {
  if (!raw?.trim()) return null;
  const code = cleanTillCode(raw);
  if (!code) throw new DomainError("invalid_till_code", 400, "Դրամարկղի կոդը 1-ից 5 թվանշան է", "Код на кассе: от 1 до 5 цифр");
  const holder = db.products.find((p) => p.storeId === storeId && p.id !== ownerId && p.isActive && (p.tillCode === code || cleanTillCode(p.weightPlu) === code));
  if (holder) {
    throw new DomainError("till_code_taken", 409, `${code} կոդն արդեն ունի «${holder.nameHy}» ապրանքը`, `Код ${code} уже у товара «${holder.nameRu || holder.nameHy}»`);
  }
  return code;
}

/** Коды всем товарам магазина, которым они нужны и у которых их ещё нет. Прочитаны должны быть все товары. */
function giveTillCodes(db: DatabaseShape, storeId: string): Map<string, string> {
  const given = assignTillCodes(db.products.filter((p) => p.storeId === storeId && p.isActive && !p.isMaterial));
  for (const product of db.products) {
    const code = given.get(product.id);
    if (code) Object.assign(product, { tillCode: code, updatedAt: nowIso() });
  }
  return given;
}

const lacksTillCode = (p: Product) => p.isActive && !p.isMaterial && !tillCodeOf(p) && needsTillCode(p);

/** Дописывает коды, если среди этих товаров есть такие без кода. */
async function withTillCodes(storeId: string, products: Product[]): Promise<Product[]> {
  if (!products.some(lacksTillCode)) return products;
  const given = await mutateDb({ store: storeId, products: "all" }, (db) => giveTillCodes(db, storeId));
  return products.map((p) => (given.has(p.id) ? { ...p, tillCode: given.get(p.id)! } : p));
}

export async function upsertProduct(storeId: string, input: ProductInput, branchId?: string | null) {
  await ensureMasterCatalogSeeded();
  const saved = await mutateDb({ store: storeId, ...productScope([input]) }, (db) => upsertProductInDb(db, storeId, input, branchId));
  return (await withTillCodes(storeId, [saved]))[0]!;
}

/** Оптовая цена из карточки. На табак её нет: продать в рознице дешевле обычного закон не даёт. */
function wholesaleIn(now: Pick<Product, "wholesalePriceAmd" | "wholesaleFromQty">, input: ProductInput): Pick<Product, "wholesalePriceAmd" | "wholesaleFromQty"> {
  const price = input.wholesalePriceAmd === undefined ? (now.wholesalePriceAmd ?? null) : Math.round(Number(input.wholesalePriceAmd) || 0) || null;
  const fromQty = input.wholesaleFromQty === undefined ? (now.wholesaleFromQty ?? 0) : roundQty(Number(input.wholesaleFromQty) || 0);
  if ((price !== null && !(price > 0 && price < 1_000_000_000)) || !(fromQty >= 0 && fromQty <= 1_000_000)) throw new DomainError("invalid_price", 400, "Ստուգեք մեծածախ գինը", "Проверьте оптовую цену");
  return discountBanned(input.adgCode) ? { wholesalePriceAmd: null, wholesaleFromQty: 0 } : { wholesalePriceAmd: price, wholesaleFromQty: fromQty };
}

function upsertProductInDb(db: DatabaseShape, storeId: string, input: ProductInput, branchId?: string | null): Product {
  if (!isOfficialClassifierCode(input.adgCode)) throw new DomainError("invalid_classifier");
  if (!Number.isInteger(input.dep ?? 1) || (input.dep ?? 1) <= 0) throw new DomainError("invalid_dep");
  const save = (): Product => {
    const existing = input.id
      ? db.products.find((p) => p.id === input.id && p.storeId === storeId)
      : db.products.find((p) => p.storeId === storeId && p.sku === input.sku);
    const targetBranch = operationalBranchId(db, storeId, branchId);
    const barcodes = input.barcodes ? claimBarcodes(db, storeId, existing?.id ?? null, input.barcodes, false) : undefined;
    const tillCode = input.tillCode === undefined ? undefined : claimTillCode(db, storeId, existing?.id ?? null, input.tillCode);
    if (existing) {
      // пока товар был удалён, его код мог достаться другому
      if (!existing.isActive && tillCode === undefined) existing.tillCode = null;
      // удалённый товар завели заново
      existing.isActive = true;
      existing.sku = input.sku;
      existing.nameHy = input.nameHy;
      existing.nameRu = input.nameRu;
      existing.adgCode = input.adgCode;
      existing.dep = input.dep ?? existing.dep;
      existing.unit = input.unit ?? existing.unit;
      existing.salePriceAmd = input.salePriceAmd ?? existing.salePriceAmd;
      if (input.costPriceAmd !== undefined) existing.costPriceAmd = input.costPriceAmd;
      Object.assign(existing, wholesaleIn(existing, input));
      existing.minStockQty = input.minStockQty ?? existing.minStockQty;
      existing.weightPlu = input.weightPlu ?? existing.weightPlu;
      if (tillCode !== undefined) existing.tillCode = tillCode;
      if (input.brand !== undefined) existing.brand = cleanBrand(input.brand);
      if (barcodes) existing.barcodes = barcodes;
      if (input.isQuickTile !== undefined) existing.isQuickTile = Boolean(input.isQuickTile);
      if (input.isMaterial !== undefined) existing.isMaterial = Boolean(input.isMaterial);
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
      ...wholesaleIn({ wholesalePriceAmd: null, wholesaleFromQty: 0 }, input),
      stockQty: input.stockQty ?? 0,
      minStockQty: input.minStockQty ?? 0,
      weightPlu: input.weightPlu ?? null,
      tillCode: tillCode ?? null,
      brand: cleanBrand(input.brand) || cleanBrand(knownBrand(db.masterCatalog, barcodes ?? [], input.nameRu, input.nameHy)),
      isActive: true,
      isQuickTile: !input.isMaterial && (input.isQuickTile ?? suggestQuickTile(barcodes ?? [])),
      isMaterial: Boolean(input.isMaterial),
      barcodes: barcodes ?? [],
      updatedAt: nowIso(),
    };
    db.products.push(product);
    seedBranchStockForProduct(db, storeId, product, targetBranch);
    syncCatalogStockMirror(db, product);
    return overlayProduct(db, product, targetBranch);
  };
  const product = save();
  contributeAnonymousCatalogInDb(db, storeId, {
    nameHy: product.nameHy,
    nameRu: product.nameRu,
    adgCode: product.adgCode,
    unit: product.unit,
    brand: product.brand,
    barcodes: product.barcodes,
    industry: input.industry,
    category: input.category,
  });
  return product;
}

/** Товары из готового списка: магазин вписал цены, остальное известно. Те, что уже есть, остаются как были. */
export async function addReadyGoods(storeId: string, raw: unknown, branchId?: string | null): Promise<Product[]> {
  const known = await listProducts(storeId, branchId);
  const rows = readyPicks(raw)
    .filter((good) => !findReady(good, known))
    .map(({ salePriceAmd, ...good }) => ({ ...good, sku: good.nameHy, price: salePriceAmd }));
  return rows.length > 0 ? (await importProducts(storeId, rows, branchId)).products : [];
}

export async function deleteProduct(storeId: string, id: string) {
  return mutateDb({ store: storeId, products: { ids: [id] } }, (db) => {
    const product = db.products.find((p) => p.id === id && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    product.isActive = false;
    product.updatedAt = nowIso();
    return { ok: true };
  });
}

/** Движение одного товара из кабинета: та же операция, что и список, только из одной строки. */
export async function applyStockMove(
  storeId: string,
  input: { productId: string; type: StockMoveType; qty: number; costPriceAmd?: number | null; note?: string; branchId?: string | null }
) {
  const { productId, qty, costPriceAmd, ...rest } = input;
  return (await applyStockBatch(storeId, { ...rest, lines: [{ productId, qty, costPriceAmd }] }))[0]!;
}

export interface StockBatchLine {
  productId?: string;
  sku?: string;
  qty: number;
  costPriceAmd?: number | null;
  /** Сумма строки из счёта поставщика: цена за штуку округлена, сумма точная. */
  sumAmd?: number | null;
  /** Годен до, ГГГГ-ММ-ДД. */
  expiresOn?: string | null;
}

type StockBatchType = "receive" | "writeoff" | "inventory";

function isBatchType(type: unknown): type is StockBatchType {
  return type === "receive" || type === "writeoff" || type === "inventory";
}

const batchApplied = (db: DatabaseShape, batchId: string) => db.stockMoves.some((move) => move.id.startsWith(`${batchId}:`));

/** Одна складская операция из многих строк. Повтор с тем же batchId ничего не меняет. */
function applyStockLines(
  db: DatabaseShape,
  storeId: string,
  branchId: string,
  batch: { batchId: string; type: StockBatchType; lines: StockBatchLine[]; note?: string | null; createdAt?: string; delivery?: DeliveryInfo; author?: string }
): Product[] {
  const touched: Product[] = [];
  if (batchApplied(db, batch.batchId)) return touched;
  const createdAt = batch.createdAt ?? nowIso();
  const taken: Array<{ qty: number; costPriceAmd: number | null; sumAmd?: number | null }> = [];
  batch.lines.forEach((line, index) => {
    const product =
      db.products.find((p) => p.storeId === storeId && p.id === line.productId) ??
      (line.sku ? db.products.find((p) => p.storeId === storeId && p.sku === line.sku) : undefined);
    const qty = roundQty(Number(line.qty));
    if (!product || !Number.isFinite(qty)) return;
    const row = stockRow(db, branchId, product.id);
    const beforeQty = batch.type === "inventory" ? roundQty(row.stockQty) : null;
    row.stockQty = roundQty(batch.type === "inventory" ? qty : row.stockQty + (batch.type === "writeoff" ? -qty : qty));
    const newCost = line.costPriceAmd == null ? null : roundMoney(Number(line.costPriceAmd));
    // цену в накладной не меняли: приход считается по той, что в карточке
    const costPriceAmd = newCost ?? (batch.type === "receive" ? product.costPriceAmd : null);
    if (newCost !== null) product.costPriceAmd = newCost;
    product.updatedAt = nowIso();
    syncCatalogStockMirror(db, product);
    db.stockMoves.push({
      id: `${batch.batchId}:${index}`,
      storeId,
      branchId,
      productId: product.id,
      type: batch.type,
      qty,
      costPriceAmd,
      note: batch.note ?? null,
      counterpartBranchId: null,
      beforeQty,
      createdAt,
    });
    if (batch.type === "receive" && line.expiresOn) pushBatch(db, { id: `${batch.batchId}:${index}`, storeId, branchId, productId: product.id, qty, deliveryId: batch.batchId, expiresOn: line.expiresOn });
    touched.push(product);
    taken.push({ qty, costPriceAmd, sumAmd: line.sumAmd });
  });
  if (batch.type === "receive" && taken.length > 0) {
    const info = cleanDelivery(batch.delivery);
    db.deliveries.push({
      id: batch.batchId,
      storeId,
      branchId,
      supplier: info.supplier,
      number: info.number,
      invoiceDate: info.date,
      totalAmd: deliveryTotal(taken),
      positions: taken.length,
      kind: "receive",
      surplusAmd: 0,
      shortageAmd: 0,
      author: (batch.author ?? "").slice(0, 120),
      originalId: null,
      otherAmd: 0,
      inDebt: true,
      canceledAt: null,
      createdAt,
    });
  }
  return touched;
}

export async function applyStockBatch(
  storeId: string,
  input: { batchId?: string; type: string; lines: StockBatchLine[]; note?: string; branchId?: string | null; delivery?: DeliveryInfo; paid?: PaymentInput; author?: string },
  /** Что ещё записать той же операцией. */
  also?: (db: DatabaseShape, deliveryId: string) => void
) {
  const { type, lines } = input;
  if (!isBatchType(type) || !Array.isArray(lines) || lines.length === 0 || lines.length > 1000) throw new DomainError("invalid_move");
  for (const line of lines) {
    const qty = Number(line.qty);
    const cost = line.costPriceAmd == null ? 0 : Number(line.costPriceAmd);
    const min = type === "inventory" ? 0 : 0.001;
    if (!Number.isFinite(qty) || qty < min || qty > 1_000_000 || !(cost >= 0)) throw new DomainError("invalid_move");
  }
  const batchId = /^[\w-]{8,64}$/.test(input.batchId ?? "") ? `${storeId}:${input.batchId}` : newId();
  return mutateDb({ store: storeId, products: { ids: lines.map((line) => line.productId ?? "") }, moves: { batches: [batchId] }, deliveries: {}, suppliers: true, batches: true }, (db) => {
    if (lines.some((line) => !db.products.some((p) => p.id === line.productId && p.storeId === storeId))) {
      throw new DomainError("not_found", 404);
    }
    const branchId = operationalBranchId(db, storeId, input.branchId);
    if (batchApplied(db, batchId)) throw new DomainError("already_received", 409);
    const touched = applyStockLines(db, storeId, branchId, { batchId, type, lines, note: input.note, delivery: input.delivery, author: input.author });
    if (type === "receive" && input.paid) pushPayment(db, storeId, input.delivery?.supplier ?? "", input.paid, { author: input.author, deliveryId: batchId });
    also?.(db, batchId);
    return touched.map((p) => overlayProduct(db, p, branchId));
  });
}

const DELIVERIES_SHOWN = 300;

export async function listDeliveries(storeId: string, branchId?: string | null): Promise<Delivery[]> {
  const filter = resolveBranchFilter(await readDb({ store: storeId }), storeId, branchId);
  const db = await readDb({ store: storeId, deliveries: { latest: { limit: DELIVERIES_SHOWN, kind: "receive", ...(filter === "all" ? {} : { branchId: filter }) } } });
  return [...db.deliveries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface DeliveryLine {
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  qty: number;
  costPriceAmd: number | null;
  /** Сколько из этого уже вернули поставщику. */
  returnedQty: number;
}

export async function getDelivery(storeId: string, id: string): Promise<{ delivery: Delivery; lines: DeliveryLine[] }> {
  const { deliveries, stockMoves } = await readDb({ store: storeId, deliveries: { ids: [id] }, moves: { batches: [id] } });
  const delivery = deliveries.find((d) => d.id === id && d.kind === "receive");
  if (!delivery) throw new DomainError("not_found", 404);
  const moves = stockMoves.filter((m) => m.type === "receive");
  const { products } = await readDb({ store: storeId, products: { ids: moves.map((m) => m.productId) } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const docs = (await readDb({ store: storeId, deliveries: { latest: { limit: 1_000_000, kind: "supplier_return", from: delivery.createdAt } } })).deliveries.filter((d) => d.originalId === id);
  const back = docs.length > 0 ? returnedFrom({ deliveries: docs, stockMoves: (await readDb({ store: storeId, moves: { batches: docs.map((d) => d.id) } })).stockMoves }, id) : new Map<string, number>();
  return {
    delivery,
    lines: moves
      .sort((a, b) => Number(a.id.slice(id.length + 1)) - Number(b.id.slice(id.length + 1)))
      .map((m) => {
        const product = byId.get(m.productId);
        return { productId: m.productId, nameHy: product?.nameHy ?? "", nameRu: product?.nameRu ?? "", unit: product?.unit ?? "", qty: m.qty, costPriceAmd: m.costPriceAmd, returnedQty: back.get(m.productId) ?? 0 };
      }),
  };
}

/** Ошибочный приход: товар уходит с остатка обратно, а сам приход остаётся в журнале с пометкой. */
export async function cancelDelivery(storeId: string, id: string): Promise<Delivery> {
  const { lines } = await getDelivery(storeId, id);
  if (lines.some((line) => line.returnedQty > 0)) {
    throw new DomainError("has_returns", 409, "Այս մուտքից ապրանք արդեն վերադարձվել է մատակարարին, չեղարկել հնարավոր չէ", "По этому приходу уже был возврат поставщику, отменить его нельзя");
  }
  return mutateDb(
    { store: storeId, products: { ids: lines.map((line) => line.productId) }, moves: { batches: [id] }, deliveries: { ids: [id] }, batches: { deliveries: [id] } },
    (db) => {
      const delivery = db.deliveries.find((d) => d.id === id);
      if (!delivery) throw new DomainError("not_found", 404);
      if (delivery.canceledAt) return delivery;
      applyStockLines(db, storeId, delivery.branchId, {
        batchId: `${id}:cancel`,
        type: "writeoff",
        lines: lines.map(({ productId, qty }) => ({ productId, qty })),
      });
      delivery.canceledAt = nowIso();
      for (const batch of db.productBatches) if (batch.deliveryId === id) batch.closedAt = delivery.canceledAt;
      return delivery;
    }
  );
}

/** Насчитанное: сколько штук и сколько миллисекунд назад. Время с часов телефона не берём: они могут врать. */
export interface CountLine {
  productId: string;
  qty: number;
  agoMs: number;
}

const COUNT_LINES_MAX = 20_000;
const COUNT_AGE_MAX_MS = 7 * 24 * 3_600_000;

/** На сколько движение изменило остаток. У пересчёта это разница, а не само число. */
function moveEffect(move: StockMove): number {
  if (move.type === "inventory") return move.beforeQty == null ? 0 : move.qty - move.beforeQty;
  return move.type === "receive" || move.type === "transfer_in" || move.type === "return" || move.type === "produce_in" ? move.qty : -move.qty;
}

/**
 * Инвентаризация. Магазин при этом торгует: проданное после того, как товар посчитали, вычитается из насчитанного,
 * иначе такая продажа вернулась бы на склад. `zeroRest`: того, чего не насчитали, на точке нет.
 */
export async function saveCount(
  storeId: string,
  input: { batchId?: string; branchId?: string | null; lines: CountLine[]; zeroRest?: boolean; author?: string }
): Promise<Delivery> {
  const { lines } = input;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > COUNT_LINES_MAX) throw new DomainError("invalid_move");
  for (const line of lines) {
    const [qty, ago] = [Number(line.qty), Number(line.agoMs)];
    if (!Number.isFinite(qty) || qty < 0 || qty > 1_000_000 || !(ago >= 0)) throw new DomainError("invalid_move");
    if (ago > COUNT_AGE_MAX_MS) {
      throw new DomainError("count_too_old", 409, "Հաշվարկը սկսվել է ավելի քան 7 օր առաջ։ Մաքրեք ցուցակը և հաշվեք նորից։", "Подсчёт начат больше 7 дней назад. Очистите список и посчитайте заново.");
    }
  }
  if (new Set(lines.map((line) => line.productId)).size !== lines.length) throw new DomainError("invalid_move");
  const now = Date.now();
  const since = new Date(now - Math.max(...lines.map((line) => Number(line.agoMs)))).toISOString();
  const id = /^[\w-]{8,64}$/.test(input.batchId ?? "") ? `${storeId}:${input.batchId}` : newId();
  const scope: DbScope = {
    store: storeId,
    products: input.zeroRest ? "all" : { ids: lines.map((line) => line.productId) },
    moves: { batches: [id], since },
    sales: { soldSince: since },
    deliveries: { latest: { limit: 1, kind: "count" } },
  };
  return mutateDb(scope, (db) => {
    const own = new Map(db.products.filter((p) => p.storeId === storeId).map((p) => [p.id, p]));
    if (lines.some((line) => !own.has(line.productId))) throw new DomainError("not_found", 404);
    if (batchApplied(db, id)) throw new DomainError("already_received", 409);
    const branchId = operationalBranchId(db, storeId, input.branchId);
    /** Что случилось с товаром на этой точке после подсчёта. */
    const later = new Map<string, Array<{ at: string; effect: number }>>();
    const note = (productId: string, at: string, effect: number) => later.set(productId, [...(later.get(productId) ?? []), { at, effect }]);
    for (const r of db.receipts) {
      if (r.storeId !== storeId || r.branchId !== branchId || r.createdAt < since) continue;
      for (const item of r.items) note(item.productId, r.createdAt, r.type === "sale" ? -item.qty : item.qty);
    }
    for (const m of db.stockMoves) if (m.storeId === storeId && m.branchId === branchId && m.createdAt >= since) note(m.productId, m.createdAt, moveEffect(m));

    const counted = lines.map((line) => ({ product: own.get(line.productId)!, qty: Number(line.qty), at: new Date(now - Number(line.agoMs)).toISOString() }));
    if (input.zeroRest) {
      const seen = new Set(lines.map((line) => line.productId));
      for (const product of own.values()) {
        if (!seen.has(product.id) && product.isActive && stockRow(db, branchId, product.id).stockQty !== 0) counted.push({ product, qty: 0, at: since });
      }
    }
    const createdAt = nowIso();
    let [surplusAmd, shortageAmd] = [0, 0];
    counted.forEach(({ product, qty, at }, index) => {
      const row = stockRow(db, branchId, product.id);
      const beforeQty = roundQty(row.stockQty);
      const nowQty = roundQty(qty + (later.get(product.id) ?? []).filter((e) => e.at >= at).reduce((sum, e) => sum + e.effect, 0));
      row.stockQty = nowQty;
      product.updatedAt = createdAt;
      syncCatalogStockMirror(db, product);
      const difference = roundMoney((nowQty - beforeQty) * (product.costPriceAmd ?? 0));
      if (difference > 0) surplusAmd += difference;
      else shortageAmd -= difference;
      db.stockMoves.push({
        id: `${id}:${index}`, storeId, branchId, productId: product.id, type: "inventory", qty: nowQty, beforeQty, costPriceAmd: product.costPriceAmd, note: null, counterpartBranchId: null, createdAt,
      });
    });
    const document: Delivery = {
      id, storeId, branchId, supplier: "", number: String((Number(db.deliveries.find((d) => d.kind === "count")?.number) || 0) + 1), invoiceDate: null,
      totalAmd: roundMoney(surplusAmd - shortageAmd), positions: counted.length, kind: "count", surplusAmd: roundMoney(surplusAmd), shortageAmd: roundMoney(shortageAmd),
      author: String(input.author ?? "").slice(0, 120), originalId: null, otherAmd: 0, inDebt: true, canceledAt: null, createdAt,
    };
    db.deliveries.push(document);
    return document;
  });
}

export async function listCounts(storeId: string, branchId?: string | null): Promise<Delivery[]> {
  const filter = resolveBranchFilter(await readDb({ store: storeId }), storeId, branchId);
  const db = await readDb({ store: storeId, deliveries: { latest: { limit: DELIVERIES_SHOWN, kind: "count", ...(filter === "all" ? {} : { branchId: filter }) } } });
  return db.deliveries.filter((d) => d.kind === "count").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface CountedRow {
  productId: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  beforeQty: number;
  qty: number;
  difference: number;
  costPriceAmd: number | null;
  differenceAmd: number | null;
}

/** Строки инвентаризации: сначала недостача, потом излишек, потом то, что сошлось. */
export async function getCount(storeId: string, id: string): Promise<{ count: Delivery; branch: string; rows: CountedRow[] }> {
  const db = await readDb({ store: storeId, deliveries: { ids: [id] }, moves: { batches: [id] } });
  const count = db.deliveries.find((d) => d.id === id && d.kind === "count");
  if (!count) throw new DomainError("not_found", 404);
  const { products } = await readDb({ store: storeId, products: { ids: db.stockMoves.map((m) => m.productId) } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const rows = db.stockMoves.map((m): CountedRow => {
    const product = byId.get(m.productId);
    const difference = roundQty(m.qty - (m.beforeQty ?? m.qty));
    return {
      productId: m.productId, sku: product?.sku ?? "", nameHy: product?.nameHy ?? "", nameRu: product?.nameRu ?? "", unit: product?.unit ?? "",
      beforeQty: m.beforeQty ?? m.qty, qty: m.qty, difference, costPriceAmd: m.costPriceAmd, differenceAmd: m.costPriceAmd === null ? null : roundMoney(difference * m.costPriceAmd),
    };
  });
  const order = (row: CountedRow) => (row.difference < 0 ? 0 : row.difference > 0 ? 1 : 2);
  return {
    count,
    branch: db.branches.find((b) => b.id === count.branchId)?.name ?? "",
    rows: rows.sort((a, b) => order(a) - order(b) || (a.differenceAmd ?? 0) - (b.differenceAmd ?? 0) || a.nameHy.localeCompare(b.nameHy)),
  };
}

/** Складские события кассы: приход со сканера и однократная сверка остатков. */
function applyStockSyncEvent(db: DatabaseShape, storeId: string, event: OutboxEvent, branchId: string, terminalId: string): void {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(payload.lines) ? (payload.lines as StockBatchLine[]) : [];
  if (event.eventType === "STOCK_MOVED") {
    if (!isBatchType(payload.type)) return;
    applyStockLines(db, storeId, branchId, {
      batchId: `${storeId}:${event.idempotencyKey}`,
      type: payload.type,
      lines,
      createdAt: typeof payload.createdAt === "string" ? payload.createdAt : undefined,
      delivery: cleanDelivery(payload.delivery),
      author: eventActor(db, event)?.name,
    });
    return;
  }
  // Остаток одной кассы не знает о продажах другой, поэтому сверка годится только для точки с одной кассой,
  // а товары, по которым владелец уже двигал остаток в кабинете, не трогаем.
  if (db.syncEvents.some((e) => e.branchId === branchId && e.terminalId !== terminalId)) return;
  const moved = new Set(db.stockMoves.filter((m) => m.branchId === branchId).map((m) => m.productId));
  const differs = lines.filter((line) => {
    const product = db.products.find((p) => p.storeId === storeId && p.id === line.productId);
    return product && !moved.has(product.id) && stockRow(db, branchId, product.id).stockQty !== roundQty(Number(line.qty));
  });
  applyStockLines(db, storeId, branchId, { batchId: `${storeId}:${event.idempotencyKey}`, type: "inventory", lines: differs });
}

export async function createBranch(
  storeId: string,
  input: { name: string; address: string; phone?: string; hdmHost?: string; hdmPort?: number }
) {
  if (!input.name.trim() || !input.address.trim()) throw new DomainError("branch_required");
  return mutateDb({ store: storeId, products: "all" }, (db) => {
    try {
      assertBranchCapacity(db, storeId);
    } catch (error) {
      fromChain(error);
    }
    const createdAt = nowIso();
    const branchCode = newPublicId("BR");
    const terminalCode = newPublicId("TM");
    const branch: Branch = {
      id: newId(),
      publicId: branchCode,
      code: branchCode,
      storeId,
      name: input.name.trim(),
      address: input.address.trim(),
      phone: input.phone?.trim() || null,
      hdmHost: input.hdmHost?.trim() || null,
      hdmPort: input.hdmPort ?? 1025,
      hdmCrn: null,
      useExtPOS: false,
      hdmUseExtPOS: false,
      isDefault: false,
      createdAt,
    };
    db.branches.push(branch);
    seedStockForNewBranch(db, storeId, branch.id);
    try {
      assertTerminalCapacity(db, storeId);
    } catch (error) {
      fromChain(error);
    }
    const terminal: Terminal = {
      id: newId(),
      publicId: terminalCode,
      code: terminalCode,
      storeId,
      branchId: branch.id,
      name: `${branch.name} · Till`,
      bindToken: newSyncToken(),
      deviceId: null,
      status: "unbound",
      boundAt: null,
      lastSeenAt: null,
      lastSyncAt: null,
      hdmHost: branch.hdmHost,
      hdmPort: branch.hdmPort,
      hdmCrn: null,
      useExtPOS: false,
      scannerEnabled: true,
      scalesEnabled: true,
      printerHost: null,
      printerPort: 9100,
      hdmConfig: { hdmHost: branch.hdmHost, hdmPort: branch.hdmPort, useExtPOS: false },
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
  return mutateDb({ store: storeId }, (db) => {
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
  return mutateDb({ store: storeId, products: { ids: [productId] } }, (db) => {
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
  return mutateDb({ store: input.storeId }, (db) => {
    try {
      return bindDeviceToSeat(db, input);
    } catch (error) {
      fromChain(error);
    }
  });
}

export async function unlinkTerminal(storeId: string, terminalId: string) {
  return mutateDb({ store: storeId }, (db) => {
    try {
      return unlinkTerminalSeat(db, storeId, terminalId);
    } catch (error) {
      fromChain(error);
    }
  });
}

function resolveTerminal(db: Awaited<ReturnType<typeof readDb>>, storeId: string, branchId?: string | null, terminalId?: string | null): Terminal | undefined {
  if (terminalId && terminalId !== "all") {
    return db.terminals.find((t) => t.storeId === storeId && (t.id === terminalId || t.publicId === terminalId));
  }
  const target = branchId && branchId !== "all" ? operationalBranchId(db, storeId, branchId) : defaultBranch(db, storeId)?.id;
  return db.terminals.find((t) => t.storeId === storeId && (!target || t.branchId === target)) ?? db.terminals.find((t) => t.storeId === storeId);
}

function matchesTill(terminalId: string | undefined, filter?: string | null): boolean {
  return !filter || filter === "all" || terminalId === filter;
}

export async function currentShift(storeId: string, branchId?: string | null, terminalId?: string | null): Promise<Shift | undefined> {
  const db = await readDb({ store: storeId, sales: { openShifts: true } });
  const filter = resolveBranchFilter(db, storeId, branchId);
  return db.shifts.find(
    (s) =>
      s.storeId === storeId &&
      !s.closedAt &&
      (filter === "all" || s.branchId === filter) &&
      matchesTill(s.terminalId, terminalId)
  );
}

export async function openShift(storeId: string, cashierId: string, openingCashAmd: number, branchId?: string | null, terminalId?: string | null) {
  return mutateDb({ store: storeId, sales: { openShifts: true } }, (db) => {
    const terminal = resolveTerminal(db, storeId, branchId, terminalId);
    const target = terminal?.branchId ?? operationalBranchId(db, storeId, branchId);
    if (db.shifts.some((s) => s.storeId === storeId && s.terminalId === (terminal?.id ?? "till-1") && !s.closedAt)) {
      throw new DomainError("shift_already_open");
    }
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

function expectedCash(db: Awaited<ReturnType<typeof readDb>>, shift: Shift): number {
  const receipts = db.receipts.filter((r) => r.shiftId === shift.id);
  const cashSales = receipts.filter((r) => r.type === "sale").reduce((s, r) => s + r.cashAmd, 0);
  const cashReturns = receipts.filter((r) => r.type === "return").reduce((s, r) => s + r.cashAmd, 0);
  const advances = db.advances.filter((a) => a.shiftId === shift.id).reduce((s, a) => s + (a.returnOf === null ? a.cashAmd : -a.cashAmd), 0);
  const ops = db.cashOps.filter((c) => c.shiftId === shift.id);
  const cashIn = ops.filter((c) => c.isCashIn).reduce((s, c) => s + c.amountAmd, 0);
  const cashOut = ops.filter((c) => !c.isCashIn).reduce((s, c) => s + c.amountAmd, 0);
  return roundMoney(shift.openingCashAmd + cashSales - cashReturns + advances + cashIn - cashOut);
}

export const SHIFTS_SHOWN = 200;
export const RECEIPTS_SHOWN = 200;

const placeOf = (filter: BranchFilter, terminalId?: string | null) => ({
  ...(filter === "all" ? {} : { branchId: filter }),
  ...(terminalId && terminalId !== "all" ? { terminalId } : {}),
});

/** Последние смены с итогами. */
export async function listShifts(storeId: string, branchId?: string | null, terminalId?: string | null) {
  const filter = resolveBranchFilter(await readDb({ store: storeId }), storeId, branchId);
  const db = await readDb({ store: storeId, sales: { shiftPage: { limit: SHIFTS_SHOWN, ...placeOf(filter, terminalId) } } });
  const shifts = [...db.shifts].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  const sums = await shiftSums(storeId, shifts.map((s) => s.id));
  return shifts.map((s) => {
    const { cashOpsAmd, ...sum } = sums.get(s.id)!;
    return { ...s, expectedCashAmd: s.expectedCashAmd ?? roundMoney(s.openingCashAmd + sum.cashAmd + cashOpsAmd), ...sum };
  });
}

/** Последние чеки; `before` листает дальше в прошлое (сам чек с этим временем тоже приходит: вдруг он не один). */
export async function listReceipts(storeId: string, branchId?: string | null, terminalId?: string | null, before?: string | null) {
  const filter = resolveBranchFilter(await readDb({ store: storeId }), storeId, branchId);
  const page = { limit: RECEIPTS_SHOWN, ...placeOf(filter, terminalId), ...(before ? { before } : {}) };
  const db = await readDb({ store: storeId, sales: { page } });
  return [...db.receipts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getReceipt(storeId: string, id: string) {
  return (await readDb({ store: storeId, sales: { receipts: [id] } })).receipts.find((r) => r.id === id);
}

export async function previewSale(
  storeId: string,
  lines: QueueLine[],
  payments: { cash: number; card: number; idram: number },
  branchId?: string | null,
  terminalId?: string | null
) {
  const db = await readDb({ store: storeId, products: { ids: lines.map((line) => line.productId) } });
  const terminal = resolveTerminal(db, storeId, branchId, terminalId);
  const target = terminal?.branchId ?? operationalBranchId(db, storeId, branchId);
  const items = lines.map((line, idx) => {
    const raw = db.products.find((p) => p.id === line.productId && p.storeId === storeId);
    if (!raw) throw new DomainError("product_missing");
    const product = overlayProduct(db, raw, target);
    // оптовую цену ставит только сервер, в discountedLines
    const price = line.wholesaleAmd ?? product.salePriceAmd;
    const { discountAmd, totalAmd: lineTotalAmd } = lineMoney(line.qty, price, line.discountPct);
    const discount = fiscalDiscount(line.qty, price, line.discountPct);
    return {
      dep: product.dep,
      qty: line.qty,
      price,
      productCode: product.sku,
      productName: product.nameHy,
      adgCode: product.adgCode,
      unit: product.unit,
      discount: discount?.discount,
      discountType: discount?.discountType,
      product,
      discountAmd,
      lineTotalAmd,
      rpid: idx,
    };
  });
  const total = sumMoney(items.map((i) => i.lineTotalAmd));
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
    terminalId?: string | null;
  }
) {
  const preview = await previewSale(storeId, input.lines, {
    cash: input.cashAmd,
    card: input.cardAmd,
    idram: input.idramAmd,
  }, input.branchId, input.terminalId);
  if (!preview.ok) throw new DomainError(preview.error);
  let cashAmd = input.cashAmd;
  const cardAmd = input.cardAmd;
  const idramAmd = input.idramAmd;
  const paid = sumMoney([cashAmd, cardAmd, idramAmd]);
  if (paid < preview.total) throw new DomainError("insufficient_payment");
  if (paid > preview.total) cashAmd = Math.max(0, roundMoney(preview.total - cardAmd - idramAmd));

  const key = input.idempotencyKey ?? newId();
  const scope: DbScope = { store: storeId, products: { ids: input.lines.map((line) => line.productId) }, sales: { receiptKeys: [key], openShifts: true } };
  return mutateDb(scope, (db) => {
    const dup = db.receipts.find((r) => r.idempotencyKey === key);
    if (dup) return dup;
    const terminal = resolveTerminal(db, storeId, input.branchId, input.terminalId);
    const target = terminal?.branchId ?? operationalBranchId(db, storeId, input.branchId);
    const shift = db.shifts.find((s) => s.storeId === storeId && s.terminalId === (terminal?.id ?? s.terminalId) && !s.closedAt);
    if (!shift) throw new DomainError("no_open_shift");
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
        costPriceAmd: product?.costPriceAmd ?? null,
        discountBy: input.lines[item.rpid]?.discountBy ?? null,
      };
    });
    const receipt: Receipt = {
      id: receiptId,
      idempotencyKey: key,
      storeId,
      branchId: target,
      terminalId: shift.terminalId,
      shiftId: shift.id,
      type: "sale",
      originalReceiptId: null,
      totalAmd: preview.total,
      cashAmd,
      cardAmd,
      idramAmd,
      useExtPOS: terminal?.useExtPOS ?? false,
      // фискальные данные приходят только от настоящего ՀԴՄ через синхронизацию кассы
      hdmCrn: null,
      hdmRseq: null,
      hdmFiscal: null,
      createdAt: nowIso(),
      items,
    };
    db.receipts.push(receipt);
    void cashierId;
    return receipt;
  });
}

export async function lookupBarcode(storeId: string, barcode: string, branchId?: string | null) {
  return matchProductByBarcode(barcode, await pickProducts(storeId, branchId, { barcodes: [plainBarcode(barcode)], weighed: true }));
}

export async function getQueues(storeId: string, branchId?: string | null, terminalId?: string | null): Promise<HeldQueue[]> {
  const db = await readDb({ store: storeId, queues: true });
  const terminal = resolveTerminal(db, storeId, branchId, terminalId);
  const target = terminal?.branchId ?? operationalBranchId(db, storeId, branchId);
  return db.queues.filter((q) => q.storeId === storeId && q.branchId === target && matchesTill(q.terminalId, terminal?.id ?? terminalId));
}

export async function saveQueue(storeId: string, cashierId: string, slot: number, items: QueueLine[], branchId?: string | null, terminalId?: string | null) {
  if (slot < 1 || slot > 9) throw new DomainError("invalid_slot");
  return mutateDb({ store: storeId, queues: true }, (db) => {
    const terminal = resolveTerminal(db, storeId, branchId, terminalId);
    const target = terminal?.branchId ?? operationalBranchId(db, storeId, branchId);
    const existing = db.queues.find((q) => q.storeId === storeId && q.terminalId === (terminal?.id ?? "") && q.slot === slot);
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
      terminalId: terminal?.id ?? "till-1",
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

export async function dashboard(storeId: string, branchId?: string | null, terminalId?: string | null) {
  const today = startOfTodayIso();
  const db = await readDb({ store: storeId, products: { low: true }, sales: { since: today, openShifts: true }, events: { latest: true } });
  const filter = resolveBranchFilter(db, storeId, branchId);
  const receipts = db.receipts.filter(
    (r) =>
      r.storeId === storeId &&
      r.createdAt >= today &&
      r.type === "sale" &&
      (filter === "all" || r.branchId === filter) &&
      matchesTill(r.terminalId, terminalId)
  );
  const sales = sumMoney(receipts.map((r) => r.totalAmd));
  const cash = sumMoney(receipts.map((r) => r.cashAmd));
  const card = sumMoney(receipts.map((r) => r.cardAmd));
  const idram = sumMoney(receipts.map((r) => r.idramAmd));
  const shift =
    db.shifts.find(
      (s) =>
        s.storeId === storeId &&
        !s.closedAt &&
        (filter === "all" || s.branchId === filter) &&
        matchesTill(s.terminalId, terminalId)
    ) ?? null;
  const lowStock = activeProducts(db, storeId, filter).filter((p) => p.stockQty <= p.minStockQty);
  const lastSync = db.syncEvents
    .filter((e) => e.storeId === storeId && (filter === "all" || e.branchId === filter) && matchesTill(e.terminalId, terminalId))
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
    terminals: db.terminals.filter((t) => t.storeId === storeId && (filter === "all" || t.branchId === filter)),
    store: db.stores.find((s) => s.id === storeId) ?? null,
    branchFilter: filter,
    terminalFilter: terminalId ?? "all",
  };
}

export async function listStaff(organizationId: string) {
  return (await readDb({ organization: organizationId })).users.filter((u) => u.organizationId === organizationId).map(publicUser);
}

export async function addStaff(
  organizationId: string,
  storeId: string,
  input: {
    name: string;
    phone?: string;
    email?: string;
    password: string;
    pin?: string;
    role: Role;
    branchId?: string | null;
    terminalId?: string | null;
  }
) {
  if (input.role === "owner") throw new DomainError("cannot_add_owner");
  if (!isRole(input.role)) {
    throw new DomainError("invalid_role");
  }
  const phone = input.phone?.trim() || null;
  const email = input.email?.trim().toLowerCase() || null;
  return mutateDb({ store: storeId, organization: organizationId, who: { ...(email ? { email } : {}), ...(phone ? { phone } : {}) } }, (db) => {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("invalid_email");
    if (phone && db.users.some((u) => u.phone === phone)) throw new DomainError("phone_taken", 409);
    if (db.users.some((u) => u.email === email)) throw new DomainError("email_taken", 409);
    // бухгалтер без выбранного филиала видит весь магазин, остальные работают в основном
    const branch = input.branchId ? getBranch(db, storeId, input.branchId) : input.role === "accountant" ? undefined : defaultBranch(db, storeId);
    const terminal = input.terminalId
      ? db.terminals.find((t) => t.storeId === storeId && (t.id === input.terminalId || t.publicId === input.terminalId))
      : input.role === "cashier"
        ? db.terminals.find((t) => t.storeId === storeId && t.branchId === branch?.id)
        : undefined;
    if (input.role === "cashier" && !terminal) throw new DomainError("terminal_required");
    if (input.pin && !isValidCashierPin(input.pin)) throw new DomainError("invalid_pin");
    const user: User = {
      id: newId(),
      organizationId,
      storeId,
      branchId: branch?.id ?? null,
      terminalId: terminal?.id ?? null,
      email,
      phone,
      name: input.name,
      role: input.role,
      passwordHash: hashPassword(input.password),
      pinHash: input.pin ? hashPin(input.pin) : null,
      googleId: null,
      emailVerified: Boolean(email),
      createdAt: nowIso(),
    };
    db.users.push(user);
    return publicUser(user);
  });
}

type StaffActor = { userId: string; role: Role; organizationId: string };

/** Эти роли даёт только владелец: менеджер не назначает равных себе и не открывает закупочные цены. */
export function ownerOnlyRole(role: Role): boolean {
  return role === "manager" || role === "accountant";
}

/** Владельца, менеджеров и бухгалтера меняет только владелец: иначе менеджер поставил бы владельцу свой PIN и вошёл за него. */
function staffFor(db: DatabaseShape, actor: StaffActor, userId: string): User {
  const user = db.users.find((u) => u.id === userId && u.organizationId === actor.organizationId);
  if (!user) throw new DomainError("not_found", 404);
  const senior = user.role === "owner" || user.role === "manager" || user.role === "accountant";
  if (senior && actor.role !== "owner" && actor.userId !== user.id) throw new DomainError("forbidden", 403);
  return user;
}

/** Новый пароль сотруднику даёт тот же, кто может менять его PIN. */
export async function assertStaffManaged(actor: StaffActor, userId: string): Promise<void> {
  staffFor(await readDb({ organization: actor.organizationId }), actor, userId);
}

export async function setStaffPin(actor: StaffActor, userId: string, pin: string) {
  if (!isValidCashierPin(pin)) throw new DomainError("invalid_pin");
  return mutateDb({ organization: actor.organizationId }, (db) => {
    const user = staffFor(db, actor, userId);
    user.pinHash = hashPin(pin);
    return publicUser(user);
  });
}

export async function setStaffRole(actor: StaffActor, userId: string, role: Role) {
  if (!isRole(role) || role === "owner") throw new DomainError("invalid_role");
  return mutateDb({ organization: actor.organizationId }, (db) => {
    const user = staffFor(db, actor, userId);
    if (user.role === "owner" || user.id === actor.userId) throw new DomainError("forbidden", 403);
    if (ownerOnlyRole(role) && actor.role !== "owner") throw new DomainError("forbidden", 403);
    user.role = role;
    if (role === "accountant") {
      user.branchId = null;
      user.terminalId = null;
    } else if (!user.branchId) user.branchId = defaultBranch(db, user.storeId)?.id ?? null;
    if (role === "cashier" && !user.terminalId) {
      user.terminalId = db.terminals.find((t) => t.storeId === user.storeId && (!user.branchId || t.branchId === user.branchId))?.id ?? null;
    }
    return publicUser(user);
  });
}

/** Доступ пропадает сразу на сайте и со следующей сверкой на кассах; чеки и смены сотрудника остаются. */
export async function removeStaff(actor: StaffActor, userId: string) {
  return mutateDb({ organization: actor.organizationId }, (db) => {
    const user = staffFor(db, actor, userId);
    if (user.role === "owner" || user.id === actor.userId) throw new DomainError("forbidden", 403);
    db.users = db.users.filter((u) => u.id !== user.id);
    return { ok: true };
  });
}

export async function listDesktopStaff(storeId: string) {
  // бухгалтеру на кассе делать нечего, а старые программы приняли бы незнакомую роль за кассира
  return (await readDb({ store: storeId })).users.filter((u) => u.storeId === storeId && u.role !== "accountant").map(desktopStaff);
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
    industries?: string[];
    allIndustries?: boolean;
    takesOrders?: boolean;
  }
) {
  return mutateDb({ store: storeId }, (db) => {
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
    if (input.industries !== undefined) {
      const next = normalizeIndustries(input.industries);
      store.industries = next.length ? next : defaultStoreIndustries();
    }
    if (input.allIndustries !== undefined) store.allIndustries = Boolean(input.allIndustries);
    if (typeof input.takesOrders === "boolean") store.takesOrders = input.takesOrders;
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

export async function getSettingsBundle(storeId: string) {
  const db = await readDb({ store: storeId, orders: true, recipes: true });
  const store = db.stores.find((s) => s.id === storeId);
  const branch = defaultBranch(db, storeId);
  const terminal = branch ? db.terminals.find((t) => t.branchId === branch.id) : db.terminals.find((t) => t.storeId === storeId);
  return {
    store,
    branch,
    terminal,
    branches: listBranches(db, storeId),
    terminals: db.terminals.filter((t) => t.storeId === storeId),
    takesOrders: takesOrders(db, store),
  };
}

/** За пять дней до конца срока и пока он не оплачен: что показать владельцу на каждой странице кабинета. */
function reminderFor(db: DatabaseShape, organizationId: string): { status: string; endsAt: string; billNo: string | null; billedAt: string | null } | null {
  const saved = db.subscriptions.find((s) => s.organizationId === organizationId);
  if (!saved) return null;
  const { status, trialEndsAt, currentPeriodEnd } = evaluateSubscription(saved);
  const endsAt = saved.status === "trial" ? trialEndsAt : currentPeriodEnd;
  if (Date.parse(endsAt) - Date.now() > 5 * 86_400_000) return null;
  const open = db.invoices.find((i) => i.organizationId === organizationId && shownInvoice(i).status === "pending");
  return { status, endsAt, billNo: open?.billNo ?? null, billedAt: open?.createdAt ?? null };
}

export async function billingReminder(organizationId: string) {
  return reminderFor(await readDb({ organization: organizationId }), organizationId);
}

/** У кого оплачено больше двух месяцев вперёд, тому об акции не напоминаем. */
const PROMO_QUIET_MS = 60 * 86_400_000;

/** Что владелец магазина видит над страницами кабинета: срок оплаты и акция на год по его тарифу. */
export async function ownerNotices(organizationId: string) {
  const offer = await yearOffer();
  const db = await readDb({ organization: organizationId });
  const sub = db.subscriptions.find((s) => s.organizationId === organizationId);
  const plan = db.tariffPlans.find((p) => p.code === sub?.planId && p.isActive);
  const paidAhead = sub?.status === "active" && Date.parse(sub.currentPeriodEnd) - Date.now() > PROMO_QUIET_MS;
  const price = sub && plan && !paidAhead ? quote(plan, 12, sub.extraTills, offer) : null;
  return {
    billing: reminderFor(db, organizationId),
    raise: sub && plan ? raiseFor(plan, sub.extraTills) : null,
    promo: price?.promo ? { percent: offer.promo.percent, until: new Date(promoEnd(offer)).toISOString(), amountAmd: price.amountAmd, fullAmd: price.fullAmd } : null,
  };
}

/** Тариф магазина с его условиями сейчас. Тариф могли убрать с сайта, но у тех, кто заплатил, он ещё идёт. */
export async function storeTerms(storeId: string) {
  const db = await readDb({ store: storeId });
  const { planId, maxBranches, maxTerminals } = limitsForStore(db, storeId);
  const plan = tariffFor(db, planId);
  return { planId, maxBranches, maxTerminals, nameHy: plan?.nameHy ?? planId, nameRu: plan?.nameRu ?? planId };
}

export async function getSubscription(organizationId: string): Promise<Subscription | null> {
  const sub = (await readDb({ organization: organizationId })).subscriptions.find((s) => s.organizationId === organizationId);
  return sub ? evaluateSubscription(sub) : null;
}

/** Что покупает магазин: тариф, срок и кассы сверх тарифа. */
export interface Order {
  planId: PlanId;
  months: number;
  extraTills: number;
}

function planOf(db: DatabaseShape, planId: string): TariffPlan {
  const plan = db.tariffPlans.find((p) => p.code === planId && p.isActive);
  if (!plan) throw new DomainError("invalid_plan");
  return plan;
}

/** Счёт ещё можно оплатить: цена та же, что сейчас, либо это счёт по акции и его срок не вышел. */
function invoiceCurrent(db: DatabaseShape, invoice: Invoice, offer: YearOffer, now = Date.now()): boolean {
  if (invoice.status !== "pending") return false;
  const plan = db.tariffPlans.find((p) => p.code === invoice.planId && p.isActive);
  if (!plan) return false;
  if (invoice.validUntil) return Date.parse(invoice.validUntil) >= now;
  return quote(plan, invoice.months, invoice.extraTills, offer, now).amountAmd === invoice.amountAmd;
}

/** Сколько касс и филиалов будет у магазина после оплаты; если работает больше, сначала нужно решить, что оставить. */
function assertFits(db: DatabaseShape, organizationId: string, plan: TariffPlan, extraTills: number): void {
  const sub = db.subscriptions.find((s) => s.organizationId === organizationId);
  const own = sub?.planId === plan.code ? sub : undefined;
  const storeIds = new Set(db.stores.filter((s) => s.organizationId === organizationId).map((s) => s.id));
  const branches = db.branches.filter((b) => storeIds.has(b.storeId)).length;
  const maxBranches = own?.maxBranches ?? plan.maxBranches;
  if (branches > maxBranches) {
    throw new DomainError(
      "too_many_branches",
      409,
      `Ունեք ${branches} մասնաճյուղ, իսկ այս սակագնում թույլատրվում է ${maxBranches}։ Ընտրեք ավելի մեծ սակագին։`,
      `У вас филиалов: ${branches}, а в этом тарифе ${maxBranches}. Выберите тариф больше.`,
    );
  }
  const tills = db.terminals.filter((t) => storeIds.has(t.storeId) && t.deviceId).length;
  const maxTills = (own?.maxTerminals ?? plan.maxTerminals) + extraTills;
  if (tills > maxTills) {
    throw new DomainError(
      "too_many_tills",
      409,
      `Միացված է ${tills} դրամարկղ, իսկ ընտրված է ${maxTills}։ Ավելացրեք դրամարկղ կամ անջատեք ավելորդը ստորև։`,
      `Подключено касс: ${tills}, а выбрано ${maxTills}. Добавьте кассу или отвяжите лишнюю ниже.`,
    );
  }
}

/**
 * Открытый счёт. У магазина один счёт на один и тот же заказ, как бы он ни платил:
 * выбрал перевод, а потом Idram, и номер остаётся прежним.
 */
function openInvoice(db: DatabaseShape, organizationId: string, order: Order, method: string, offer: YearOffer, billNo: string): { invoice: Invoice; created: boolean } {
  const { planId, months, extraTills } = order;
  const plan = planOf(db, planId);
  const price = quote(plan, months, extraTills, offer);
  const open = db.invoices.filter(
    (i) => i.organizationId === organizationId && i.status === "pending" && i.planId === planId && i.months === months && i.extraTills === extraTills
  );
  const same = open.find((i) => i.amountAmd === price.amountAmd && invoiceCurrent(db, i, offer));
  // цену изменили или акция закончилась: старый счёт больше не действует
  for (const old of open) if (old !== same && !invoiceCurrent(db, old, offer)) old.status = "cancelled";
  if (same) {
    same.method = method;
    return { invoice: same, created: false };
  }
  const invoice: Invoice = {
    id: newId(),
    organizationId,
    storeId: db.stores.find((s) => s.organizationId === organizationId)?.id ?? "",
    billNo,
    planId,
    amountAmd: price.amountAmd,
    months,
    extraTills,
    validUntil: price.validUntil,
    status: "pending",
    method,
    idramTransId: null,
    createdAt: nowIso(),
    paidAt: null,
    monthlyAmd: price.monthlyAmd,
  };
  db.invoices.push(invoice);
  return { invoice, created: true };
}

/** Счёт по выбору магазина. */
export async function createInvoice(organizationId: string, order: PlanId | (Pick<Order, "planId"> & Partial<Order>), method: string): Promise<Invoice> {
  return (await orderInvoice(organizationId, order, method)).invoice;
}

/** Заказ из кабинета. Повторное нажатие возвращает тот же счёт с `created: false`: о нём уже написали. */
export async function orderInvoice(organizationId: string, order: PlanId | (Pick<Order, "planId"> & Partial<Order>), method: string): Promise<{ invoice: Invoice; created: boolean }> {
  const offer = await yearOffer();
  const billNo = await freeBillNo();
  const wanted = typeof order === "string" ? { planId: order } : order;
  return mutateDb({ organization: organizationId }, (db) => {
    const full: Order = { months: 1, extraTills: 0, ...wanted };
    const plan = planOf(db, full.planId);
    if (!(PAY_MONTHS as readonly number[]).includes(full.months)) throw new DomainError("invalid_months");
    if (!Number.isInteger(full.extraTills) || full.extraTills < 0 || full.extraTills > MAX_EXTRA_TILLS || (full.extraTills > 0 && !plan.extraTillAmd)) throw new DomainError("invalid_tills");
    assertFits(db, organizationId, plan, full.extraTills);
    return openInvoice(db, organizationId, full, method, offer, billNo);
  });
}

/**
 * Счёт к концу срока: на тот же срок и те же кассы, что в прошлый раз. Если магазин уже выбрал счёт сам
 * и его можно оплатить, возвращается он, и в базу ничего не пишется.
 */
export async function ensureInvoice(organizationId: string, planId: PlanId): Promise<{ invoice: Invoice; created: boolean }> {
  const offer = await yearOffer();
  const db = await readDb({ organization: organizationId });
  const own = db.invoices.filter((i) => i.organizationId === organizationId);
  const open = own.filter((i) => invoiceCurrent(db, i, offer)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (open) return { invoice: open, created: false };
  const last = own.filter((i) => i.status === "paid" && !i.refundedAt && i.planId === planId).sort((a, b) => (b.paidAt ?? "").localeCompare(a.paidAt ?? ""))[0];
  const extraTills = db.subscriptions.find((s) => s.organizationId === organizationId)?.extraTills ?? 0;
  const order = { planId, months: last?.months === 12 ? 12 : 1, extraTills };
  const billNo = await freeBillNo();
  return mutateDb({ organization: organizationId }, (fresh) => openInvoice(fresh, organizationId, order, "bank", offer, billNo));
}

export async function setStoreStatus(storeId: string, status: Store["status"]): Promise<void> {
  await mutateDb({ store: storeId }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (store) store.status = status;
  });
}

/** Короткий номер счёта: его пишут от руки в назначении платежа, и по нему видно, кто заплатил. */
async function freeBillNo(): Promise<string> {
  for (;;) {
    const billNo = `MP${randomInt(100_000, 1_000_000)}`;
    if (!(await getInvoiceByBillNo(billNo))) return billNo;
  }
}

/** Оплачено: тариф и лимиты включаются только теперь, а оставшиеся дни прошлого периода сохраняются. */
function activateSubscription(db: DatabaseShape, organizationId: string, invoice: Invoice): void {
  const { planId, months, extraTills } = invoice;
  const sub = db.subscriptions.find((s) => s.organizationId === organizationId);
  if (!sub) return;
  const plan = db.tariffPlans.find((p) => p.code === planId);
  const samePlan = sub.planId === planId;
  if (!samePlan) {
    sub.planId = planId;
    sub.seatLimit = plan?.maxTerminals ?? sub.seatLimit;
    sub.maxBranches = null;
    sub.maxTerminals = null;
  }
  sub.extraTills = extraTills;
  const end = Date.parse(sub.currentPeriodEnd);
  invoice.startsAt = new Date(Math.max(Date.now(), Number.isFinite(end) ? end : 0)).toISOString();
  sub.currentPeriodEnd = addDays(invoice.startsAt, periodDays(months));
  rememberPaidTerms(sub, plan, samePlan);
  sub.status = "active";
  sub.graceEndsAt = null;
  // остальные открытые счета за тот же срок больше не нужны
  for (const other of db.invoices) if (other.organizationId === organizationId && other.status === "pending") other.status = "cancelled";
  // приостановленный магазин после оплаты снова открыт
  for (const store of db.stores) if (store.organizationId === organizationId) store.status = "active";
}

/** Больше касс это уже договор, а не кнопка. */
export const MAX_EXTRA_TILLS = 20;
export const MANUAL_PAYMENT_METHODS = ["cash", "bank", "card", "idram", "free"] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

/** Владелец платформы принял деньги сам (наличные, перевод) или продлил бесплатно: запись остаётся в платежах. */
export async function recordPayment(input: { storeId: string; planId: string; months: number; amountAmd: number; method: string; extraTills?: number }) {
  const { months, amountAmd, method } = input;
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new DomainError("invalid_months");
  if (!Number.isInteger(amountAmd) || amountAmd < 0 || amountAmd > 100_000_000) throw new DomainError("invalid_amount");
  if (!(MANUAL_PAYMENT_METHODS as readonly string[]).includes(method)) throw new DomainError("invalid_method");
  if ((method === "free") !== (amountAmd === 0)) throw new DomainError("invalid_amount");
  if (input.extraTills !== undefined && (!Number.isInteger(input.extraTills) || input.extraTills < 0 || input.extraTills > 1000)) throw new DomainError("invalid_tills");
  const billNo = await freeBillNo();
  return mutateDb({ store: input.storeId }, (db) => {
    const store = db.stores.find((s) => s.id === input.storeId);
    if (!store) throw new DomainError("not_found", 404);
    const plan = db.tariffPlans.find((p) => p.code === input.planId);
    if (!plan) throw new DomainError("invalid_plan");
    const sub = db.subscriptions.find((s) => s.organizationId === store.organizationId);
    const extraTills = input.extraTills ?? (sub?.planId === input.planId ? sub.extraTills : 0);
    const stamp = nowIso();
    const invoice: Invoice = {
      id: newId(),
      organizationId: store.organizationId,
      storeId: store.id,
      billNo,
      planId: input.planId,
      amountAmd,
      months,
      extraTills,
      validUntil: null,
      status: "paid",
      method,
      idramTransId: null,
      createdAt: stamp,
      paidAt: stamp,
      monthlyAmd: plan.priceAmd + plan.extraTillAmd * extraTills,
    };
    db.invoices.push(invoice);
    activateSubscription(db, store.organizationId, invoice);
    return invoice;
  });
}

/** Оплаченный год, который ещё идёт, и сколько вернуть, если магазин откажется сегодня. */
export function yearInUse(
  db: Pick<DatabaseShape, "invoices" | "tariffPlans">,
  organizationId: string,
  now = Date.now()
): (YearRefund & { invoice: Invoice; paidAmd: number; monthlyAmd: number; startsAt: string }) | null {
  const invoice = db.invoices
    .filter((i) => i.organizationId === organizationId && i.status === "paid" && i.months === 12 && i.amountAmd > 0 && !i.refundedAt && i.paidAt)
    .sort((a, b) => b.paidAt!.localeCompare(a.paidAt!))[0];
  if (!invoice) return null;
  const startsAt = invoice.startsAt ?? invoice.paidAt!;
  if (Date.parse(startsAt) + periodDays(12) * 86_400_000 <= now) return null;
  const plan = db.tariffPlans.find((p) => p.code === invoice.planId);
  const monthlyAmd = invoice.monthlyAmd ?? (plan ? plan.priceAmd + plan.extraTillAmd * invoice.extraTills : null);
  if (!monthlyAmd) return null;
  return { invoice, paidAmd: invoice.amountAmd, monthlyAmd, startsAt, ...yearRefund({ paidAmd: invoice.amountAmd, monthlyAmd, startsAt }, now) };
}

/** Магазин отказался от года: срок заканчивается сегодня, а в платеже остаётся, сколько ему вернули. Сами деньги переводит владелец платформы. */
export async function refundYear(storeId: string, expectedAmd: number, now = Date.now()): Promise<Invoice> {
  return mutateDb({ store: storeId }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    const year = store && yearInUse(db, store.organizationId, now);
    const sub = store && db.subscriptions.find((s) => s.organizationId === store.organizationId);
    if (!year || !sub) throw new DomainError("not_found", 404);
    // пока страница была открыта, начался следующий месяц: человек должен увидеть новую сумму
    if (year.refundAmd !== expectedAmd) throw new DomainError("refund_changed", 409);
    const start = Date.parse(year.startsAt);
    const unused = start + periodDays(12) * 86_400_000 - Math.max(now, start);
    sub.currentPeriodEnd = new Date(Math.max(Math.min(now, start), Date.parse(sub.currentPeriodEnd) - unused)).toISOString();
    if (sub.paidUntil && sub.paidUntil > sub.currentPeriodEnd) sub.paidUntil = sub.currentPeriodEnd;
    year.invoice.refundAmd = year.refundAmd;
    year.invoice.refundedAt = new Date(now).toISOString();
    return year.invoice;
  });
}

export async function cancelInvoice(billNo: string) {
  return mutateDb({ who: { billNo } }, (db) => {
    const invoice = db.invoices.find((i) => i.billNo === billNo);
    if (!invoice) throw new DomainError("invoice_missing", 404);
    if (invoice.status !== "pending") throw new DomainError("invoice_closed", 409);
    invoice.status = "cancelled";
    return invoice;
  });
}

export async function getInvoiceByBillNo(billNo: string) {
  const invoice = billNo ? (await readDb({ who: { billNo } })).invoices.find((i) => i.billNo === billNo) : undefined;
  return invoice && shownInvoice(invoice);
}

export async function markInvoicePaid(billNo: string, transId: string | null, method?: ManualPaymentMethod) {
  return mutateDb({ who: { billNo } }, (db) => {
    const invoice = db.invoices.find((i) => i.billNo === billNo);
    if (!invoice) throw new DomainError("invoice_missing", 404);
    if (invoice.status === "paid") return invoice;
    invoice.status = "paid";
    invoice.idramTransId = transId;
    if (method) invoice.method = method;
    invoice.paidAt = nowIso();
    activateSubscription(db, invoice.organizationId, invoice);
    return invoice;
  });
}

export async function listInvoices(organizationId: string) {
  return (await readDb({ organization: organizationId })).invoices.filter((i) => i.organizationId === organizationId).map((i) => shownInvoice(i));
}

/** Номер смены, которую кабинет завёл сам: её открытие до него не дошло. Свой у каждого магазина. */
function lostShiftId(storeId: string, shiftId: string): string {
  const hex = createHash("sha256").update(`${storeId}:${shiftId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function shiftOf(db: Awaited<ReturnType<typeof readDb>>, storeId: string, shiftId: unknown): Shift | undefined {
  const id = String(shiftId ?? "");
  return db.shifts.find((s) => s.storeId === storeId && (s.id === id || s.id === lostShiftId(storeId, id)));
}

/** Чек напечатан, и потерять его нельзя, даже если событие об открытии смены до кабинета не дошло. */
function shiftForReceipt(db: Awaited<ReturnType<typeof readDb>>, storeId: string, p: Record<string, unknown>, at: string, branchId: string, terminalId: string): Shift {
  const known = shiftOf(db, storeId, p.shiftId);
  if (known) return known;
  const shift: Shift = {
    id: lostShiftId(storeId, String(p.shiftId ?? "")),
    storeId,
    branchId,
    terminalId,
    cashierId: String(p.cashierId ?? ""),
    openedAt: at,
    closedAt: null,
    openingCashAmd: 0,
    closingCashAmd: null,
    expectedCashAmd: null,
    zReportFiscal: null,
  };
  db.shifts.push(shift);
  return shift;
}

/** Номер ФН аппарат называет только сразу после печати: у чека, прочитанного позже, вместо него прочерк. */
const FISCAL_UNKNOWN = "—";

/** Номер чека в ՀԴՄ. «—» вместо аппарата: касса его не узнала. */
function fiscalNumber(p: Record<string, unknown>): { crn: string; rseq: number } | null {
  const fiscal = (p.fiscal ?? {}) as Record<string, unknown>;
  const crn = String(fiscal.crn ?? "");
  const rseq = Number(fiscal.rseq);
  return crn && crn !== FISCAL_UNKNOWN && Number.isInteger(rseq) && rseq > 0 ? { crn, rseq } : null;
}

/**
 * Этот чек аппарата уже записан. Продажу, пробитую прямо на ՀԴՄ, могут забрать и компьютер, и телефон,
 * а чек одной кассы может прочитать с аппарата другая: склад и выручка меняются один раз.
 */
function sameDeviceReceipt(db: Awaited<ReturnType<typeof readDb>>, storeId: string, p: Record<string, unknown>): boolean {
  const printed = fiscalNumber(p);
  const twin = printed && db.receipts.find((r) => r.storeId === storeId && r.hdmCrn === printed.crn && r.hdmRseq === printed.rseq);
  return Boolean(twin && (p.fromDevice === true || twin.hdmFiscal === FISCAL_UNKNOWN));
}

/** Что нужно прочитать, чтобы применить события кассы: только товары, чеки и смены, которые в них названы. */
function eventScope(storeId: string, events: OutboxEvent[]): DbScope {
  const ids = new Set<string>();
  const skus = new Set<string>();
  const barcodes = new Set<string>();
  const tillCodes = new Set<string>();
  const receipts = new Set<string>();
  const shifts = new Set<string>();
  const closing = new Set<string>();
  const cashOps = new Set<string>();
  const orders = new Set<string>();
  const fiscal: Array<{ crn: string; rseq: number }> = [];
  const keys: string[] = [];
  let opens = false;
  let snapshot = false;
  const add = (set: Set<string>, value: unknown) => {
    if (typeof value === "string" && value) set.add(value);
  };
  for (const event of events) {
    if (!event?.idempotencyKey) continue;
    keys.push(event.idempotencyKey);
    const p = (event.payload ?? {}) as Record<string, unknown>;
    const rows = (value: unknown) => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);
    for (const row of [...rows(p.items), ...rows(p.lines)]) {
      add(ids, row?.productId);
      add(skus, row?.sku);
    }
    add(receipts, p.receiptId);
    add(receipts, p.originalReceiptId);
    const printed = event.eventType === "SALE_COMPLETED" || event.eventType === "RETURN_COMPLETED" ? fiscalNumber(p) : null;
    if (printed) fiscal.push(printed);
    if (typeof p.shiftId === "string" && p.shiftId) for (const id of [p.shiftId, lostShiftId(storeId, p.shiftId)]) add(event.eventType === "SHIFT_CLOSED" ? closing : shifts, id);
    add(cashOps, p.cashOpId);
    for (const id of orderIdsIn(p)) orders.add(id);
    if (event.eventType === "SHIFT_OPENED") opens = true;
    if (event.eventType === "STOCK_SNAPSHOT") snapshot = true;
    if (event.eventType === "PRODUCT_UPSERTED" || event.eventType === "PRODUCT_DELETED") {
      add(ids, p.id);
      add(ids, p.productId);
      add(skus, String(p.sku ?? p.id ?? p.productId ?? ""));
      if (Array.isArray(p.barcodes)) for (const code of p.barcodes) add(barcodes, String(code).trim());
      add(tillCodes, cleanTillCode(p.tillCode));
    }
  }
  return {
    store: storeId,
    products: { ids: [...ids], skus: [...skus], barcodes: [...barcodes], tillCodes: [...tillCodes] },
    sales: { receipts: [...receipts], shifts: [...shifts], closing: [...closing], closingOpen: opens, cashOps: [...cashOps], fiscal },
    moves: snapshot ? { all: true } : { batches: events.flatMap((e) => (e?.eventType === "STOCK_MOVED" ? [`${storeId}:${e.idempotencyKey}`] : [])) },
    deliveries: {},
    events: { keys, perTill: snapshot },
    catalog: { barcodes: [...barcodes] },
    batches: {},
    discounts: events.some((e) => e?.eventType === "CUSTOMER_SAVED"),
    orders: { ids: [...orders], advances: [...receipts] },
  };
}

/** Кто на кассе это сделал. Программы до 0.1.70 человека не называют. */
function eventActor(db: DatabaseShape, event: OutboxEvent): Actor | null {
  const by = (event.payload as { by?: { id?: unknown; name?: unknown } } | null)?.by;
  if (!by || typeof by.id !== "string") return null;
  return { id: by.id, name: db.users.find((u) => u.id === by.id)?.name ?? (typeof by.name === "string" ? by.name : "") };
}

/** Когда это было на кассе: без интернета событие могло ждать несколько дней. */
function eventTime(event: OutboxEvent): string {
  const at = Date.parse(event.createdAt);
  return Number.isFinite(at) && at <= Date.now() ? new Date(at).toISOString() : nowIso();
}

export async function ingestSyncEvents(
  storeId: string,
  events: OutboxEvent[],
  meta?: { deviceId?: string; branchId?: string }
) {
  await ensureMasterCatalogSeeded();
  const scope = eventScope(storeId, events);
  const { saved, ...answer } = await withoutJournal(() => mutateDb(scope, (db) => {
    const owner = db.stores.find((s) => s.id === storeId);
    if (owner) assertStoreActive(owner);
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
      const eventTerminalId = terminal?.id ?? event.terminalId;
      if (db.syncEvents.some((e) => e.storeId === storeId && e.terminalId === eventTerminalId && e.idempotencyKey === event.idempotencyKey)) {
        duplicateKeys.push(event.idempotencyKey);
        continue;
      }
      const branchId = terminal?.branchId ?? operationalBranchId(db, storeId, meta?.branchId);
      db.syncEvents.push({
        id: event.id || newId(),
        idempotencyKey: event.idempotencyKey,
        storeId,
        branchId,
        terminalId: eventTerminalId,
        deviceId: meta?.deviceId ?? null,
        eventType: event.eventType,
        payload: (event.payload ?? {}) as Record<string, unknown>,
        receivedAt: nowIso(),
      });
      applyOperationalSyncEvent(db, storeId, event, branchId, eventTerminalId);
      if (event.eventType === "STOCK_SNAPSHOT") applyStockSyncEvent(db, storeId, event, branchId, eventTerminalId);
      // каждое событие в журнал отдельно: цену могли за одну связь опустить и вернуть
      if (event.eventType === "STOCK_MOVED" || event.eventType === "PRODUCT_UPSERTED" || event.eventType === "PRODUCT_DELETED" || event.eventType === "CUSTOMER_SAVED") {
        const till = terminal ?? db.terminals.find((t) => t.id === eventTerminalId);
        journaled(db, scope, { actor: eventActor(db, event), at: eventTime(event), branchId, till: till?.name ?? "" }, () => {
          applyProductSyncEvent(db, storeId, event, branchId);
          if (event.eventType === "CUSTOMER_SAVED") applyCustomerEvent(db, storeId, (event.payload ?? {}) as Record<string, unknown>);
          if (event.eventType === "STOCK_MOVED") applyStockSyncEvent(db, storeId, event, branchId, eventTerminalId);
        });
      }
      if (event.eventType === "PRODUCT_UPSERTED") {
        const payload = (event.payload ?? {}) as Record<string, unknown>;
        contributeAnonymousCatalogInDb(db, storeId, {
          nameHy: String(payload.nameHy ?? ""),
          nameRu: String(payload.nameRu ?? payload.nameHy ?? ""),
          adgCode: String(payload.adgCode ?? ""),
          unit: String(payload.unit ?? "հատ"),
          barcodes: Array.isArray(payload.barcodes) ? payload.barcodes.map((b) => String(b)) : [],
          industry: payload.industry ? String(payload.industry) : undefined,
          category: payload.category ? String(payload.category) : undefined,
        });
      }
      acceptedKeys.push(event.idempotencyKey);
    }
    const named = new Set(events.flatMap((e) => (e?.eventType === "PRODUCT_UPSERTED" ? [String((e.payload as { id?: unknown } | null)?.id ?? "")] : [])));
    return { acceptedKeys, duplicateKeys, saved: db.products.filter((p) => named.has(p.id)) };
  }));
  await withTillCodes(storeId, saved);
  return answer;
}

/**
 * Превращает события кассы (смена, продажа, возврат, внесение/изъятие) в чеки, остатки и смены,
 * которые владелец видит на сайте. Всё привязано к магазину и точке, из которых пришло событие,
 * и безопасно к повторам: чек, смена и операция с тем же id второй раз не создаются.
 */
function applyOperationalSyncEvent(
  db: Awaited<ReturnType<typeof readDb>>,
  storeId: string,
  event: OutboxEvent,
  branchId: string,
  terminalId: string
): void {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const at = typeof p.createdAt === "string" ? p.createdAt : typeof p.openedAt === "string" ? p.openedAt : nowIso();
  switch (event.eventType) {
    case "SHIFT_OPENED": {
      const id = String(p.shiftId ?? "");
      if (!id || db.shifts.some((s) => s.id === id)) return;
      // у кассы одна открытая смена: старая запись (например, открытая когда-то из браузера) закрывается
      for (const stale of db.shifts) {
        if (stale.storeId === storeId && stale.terminalId === terminalId && !stale.closedAt) {
          stale.expectedCashAmd = expectedCash(db, stale);
          stale.closedAt = String(p.openedAt ?? at);
        }
      }
      db.shifts.push({
        id,
        storeId,
        branchId,
        terminalId,
        cashierId: String(p.cashierId ?? ""),
        openedAt: String(p.openedAt ?? at),
        closedAt: null,
        openingCashAmd: num(p.openingCashAmd),
        closingCashAmd: null,
        expectedCashAmd: null,
        zReportFiscal: null,
      });
      return;
    }
    case "SHIFT_CLOSED": {
      const shift = shiftOf(db, storeId, p.shiftId);
      if (!shift || shift.closedAt) return;
      shift.expectedCashAmd = expectedCash(db, shift);
      shift.closedAt = String(p.closedAt ?? at);
      shift.closingCashAmd = num(p.closingCashAmd);
      shift.zReportFiscal = p.zReportFiscal == null ? null : String(p.zReportFiscal);
      return;
    }
    case "CASH_OP_RECORDED": {
      const id = String(p.cashOpId ?? "");
      if (!id || db.cashOps.some((c) => c.id === id)) return;
      const shift = shiftForReceipt(db, storeId, p, at, branchId, terminalId);
      db.cashOps.push({
        id,
        idempotencyKey: event.idempotencyKey,
        storeId,
        branchId: shift.branchId,
        terminalId: shift.terminalId,
        shiftId: shift.id,
        isCashIn: Boolean(p.isCashIn),
        amountAmd: num(p.amountAmd),
        description: p.description == null ? null : String(p.description),
        createdAt: at,
      });
      return;
    }
    case "ORDER_SAVED":
      return applyOrderEvent(db, storeId, p, branchId);
    case "ADVANCE_COMPLETED":
    case "ADVANCE_RETURNED":
      return applyAdvanceEvent(db, storeId, event, p, shiftForReceipt(db, storeId, p, at, branchId, terminalId), at);
    case "SALE_COMPLETED": {
      const receiptId = String(p.receiptId ?? "");
      if (!receiptId || db.receipts.some((r) => r.id === receiptId) || sameDeviceReceipt(db, storeId, p)) return;
      const shift = shiftForReceipt(db, storeId, p, at, branchId, terminalId);
      const fiscal = (p.fiscal ?? {}) as Record<string, unknown>;
      const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const items: ReceiptItem[] = rawItems.map((raw, idx) => {
        const product = db.products.find((x) => x.id === String(raw.productId ?? "") && x.storeId === storeId);
        const qty = num(raw.qty);
        const lineTotal = num(raw.lineTotalAmd);
        if (product) {
          const row = stockRow(db, shift.branchId, product.id);
          row.stockQty -= qty;
          product.updatedAt = nowIso();
          syncCatalogStockMirror(db, product);
        }
        return {
          id: newId(),
          receiptId,
          rpid: raw.rpid === undefined ? idx : num(raw.rpid),
          productId: String(raw.productId ?? ""),
          productName: String(raw.productName ?? product?.nameHy ?? ""),
          adgCode: String(raw.adgCode ?? product?.adgCode ?? ""),
          dep: num(raw.dep, product?.dep ?? 1),
          unit: String(raw.unit ?? product?.unit ?? ""),
          qty,
          unitPriceAmd: raw.unitPriceAmd === undefined ? (qty > 0 ? Math.round(lineTotal / qty) : 0) : Math.round(num(raw.unitPriceAmd)),
          discountAmd: num(raw.discountAmd),
          lineTotalAmd: lineTotal,
          costPriceAmd: product?.costPriceAmd ?? null,
          discountBy: typeof raw.discountBy === "string" ? raw.discountBy.slice(0, 80) : null,
        };
      });
      db.receipts.push({
        id: receiptId,
        idempotencyKey: event.idempotencyKey,
        storeId,
        branchId: shift.branchId,
        terminalId: shift.terminalId,
        shiftId: shift.id,
        type: "sale",
        originalReceiptId: null,
        totalAmd: num(p.totalAmd),
        cashAmd: num(p.cashAmd),
        cardAmd: num(p.cardAmd),
        idramAmd: 0,
        useExtPOS: Boolean(p.useExtPOS),
        hdmCrn: fiscal.crn == null ? null : String(fiscal.crn),
        hdmRseq: fiscal.rseq == null ? null : num(fiscal.rseq),
        hdmFiscal: fiscal.fiscal == null ? null : String(fiscal.fiscal),
        customerId: typeof p.customerId === "string" && p.customerId ? p.customerId.slice(0, 64) : null,
        prepaidAmd: num(p.prepaidAmd),
        creditAmd: num(p.creditAmd),
        orderId: typeof p.orderId === "string" && p.orderId ? p.orderId.slice(0, 64) : null,
        createdAt: at,
        items,
      });
      settleOrder(db, p.orderId, receiptId, at);
      return;
    }
    case "RETURN_COMPLETED": {
      const receiptId = String(p.receiptId ?? "");
      if (!receiptId || db.receipts.some((r) => r.id === receiptId) || sameDeviceReceipt(db, storeId, p)) return;
      // продажа могла быть до подключения к кабинету: возврат всё равно меняет склад и деньги
      const original = db.receipts.find((r) => r.id === String(p.originalReceiptId ?? "") && r.storeId === storeId && r.type === "sale");
      const shift = shiftForReceipt(db, storeId, p, at, original?.branchId ?? branchId, original?.terminalId ?? terminalId);
      const target = original?.branchId ?? shift.branchId;
      const fiscal = (p.fiscal ?? {}) as Record<string, unknown>;
      const split = (p.split ?? {}) as Record<string, unknown>;
      const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const items: ReceiptItem[] = [];
      for (const raw of rawItems) {
        const line = original?.items.find((i) => i.rpid === num(raw.rpid, -1));
        const productId = line?.productId ?? String(raw.productId ?? "");
        const product = db.products.find((x) => x.id === productId && x.storeId === storeId);
        if (!line && !product) continue;
        const qty = num(raw.quantity);
        if (product) {
          stockRow(db, target, product.id).stockQty += qty;
          product.updatedAt = nowIso();
          syncCatalogStockMirror(db, product);
        }
        const refund = num(raw.lineRefundAmd);
        items.push({
          id: newId(),
          receiptId,
          rpid: num(raw.rpid),
          productId,
          productName: line?.productName ?? product?.nameHy ?? "",
          adgCode: line?.adgCode ?? product?.adgCode ?? "",
          dep: line?.dep ?? product?.dep ?? 1,
          unit: line?.unit ?? product?.unit ?? "",
          qty,
          unitPriceAmd: line?.unitPriceAmd ?? (qty > 0 ? Math.round(refund / qty) : 0),
          discountAmd: line && line.qty > 0 ? roundMoney(line.discountAmd * (qty / line.qty)) : 0,
          lineTotalAmd: refund,
          // вернули тот же товар: его цена закупки та, что была в день продажи
          costPriceAmd: line ? (line.costPriceAmd ?? null) : (product?.costPriceAmd ?? null),
        });
      }
      db.receipts.push({
        id: receiptId,
        idempotencyKey: event.idempotencyKey,
        storeId,
        branchId: target,
        terminalId: original?.terminalId ?? shift.terminalId,
        shiftId: shift.id,
        type: "return",
        originalReceiptId: original?.id ?? null,
        totalAmd: num(p.refundAmount),
        cashAmd: num(split.cashAmountForReturn),
        cardAmd: num(split.cardAmountForReturn),
        idramAmd: 0,
        useExtPOS: original?.useExtPOS ?? false,
        hdmCrn: fiscal.crn == null ? null : String(fiscal.crn),
        hdmRseq: fiscal.rseq == null ? null : num(fiscal.rseq),
        hdmFiscal: fiscal.fiscal == null ? null : String(fiscal.fiscal),
        customerId: original?.customerId ?? null,
        prepaidAmd: num(p.prepaidAmd),
        creditAmd: num(p.creditAmd),
        orderId: original?.orderId ?? null,
        createdAt: at,
        items,
      });
      settleOrder(db, p.orderId, null, at);
      return;
    }
    default:
      return;
  }
}

/** Код из кассы, если он свободен. Занятый не берём: товар получит следующий, и касса узнает его при сверке. */
function freeTillCode(db: DatabaseShape, storeId: string, ownerId: string, raw: unknown): string | null {
  const code = cleanTillCode(raw);
  return code && !db.products.some((p) => p.storeId === storeId && p.id !== ownerId && p.isActive && p.tillCode === code) ? code : null;
}

function applyProductSyncEvent(db: Awaited<ReturnType<typeof readDb>>, storeId: string, event: OutboxEvent, branchId: string): void {
  if (event.eventType !== "PRODUCT_UPSERTED" && event.eventType !== "PRODUCT_DELETED") return;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const productId = String(payload.id ?? payload.productId ?? "");
  if (!productId) return;
  if (event.eventType === "PRODUCT_DELETED") {
    const product = db.products.find((p) => p.id === productId && p.storeId === storeId);
    if (!product) return;
    product.isActive = false;
    product.updatedAt = nowIso();
    return;
  }
  const sku = String(payload.sku ?? productId);
  const nameHy = String(payload.nameHy ?? "");
  const nameRu = String(payload.nameRu ?? nameHy);
  const adgCode = String(payload.adgCode ?? "");
  if (!nameHy || !isOfficialClassifierCode(adgCode)) return;
  const existing = db.products.find((p) => p.id === productId && p.storeId === storeId)
    ?? db.products.find((p) => p.storeId === storeId && p.sku === sku);
  const rawBarcodes = Array.isArray(payload.barcodes) ? payload.barcodes.map((b) => String(b)) : [];
  const barcodes = claimBarcodes(db, storeId, existing?.id ?? null, rawBarcodes, true);
  if (existing) {
    existing.sku = sku;
    existing.nameHy = nameHy;
    existing.nameRu = nameRu;
    existing.adgCode = adgCode;
    existing.dep = Number(payload.dep ?? existing.dep) || existing.dep;
    existing.unit = String(payload.unit ?? existing.unit);
    existing.salePriceAmd = Number(payload.salePriceAmd ?? existing.salePriceAmd);
    if (payload.costPriceAmd !== undefined) existing.costPriceAmd = payload.costPriceAmd == null ? null : Number(payload.costPriceAmd);
    if (payload.weightPlu !== undefined) existing.weightPlu = payload.weightPlu == null ? null : String(payload.weightPlu);
    if (payload.brand !== undefined) existing.brand = cleanBrand(payload.brand);
    // пустая строка значит, что код стёрли; старая касса его не присылает, а новая до первой сверки ещё не знает
    if (typeof payload.tillCode === "string" || !existing.isActive) existing.tillCode = freeTillCode(db, storeId, existing.id, payload.tillCode);
    existing.barcodes = barcodes.length ? barcodes : existing.barcodes;
    existing.isQuickTile = payload.isQuickTile === undefined ? existing.isQuickTile : Boolean(payload.isQuickTile);
    existing.isActive = payload.isActive === undefined ? true : Boolean(payload.isActive);
    existing.updatedAt = nowIso();
    seedBranchStockForProduct(db, storeId, existing);
    const min = Number(payload.minStockQty);
    if (payload.minStockQty !== undefined && min >= 0) stockRow(db, branchId, existing.id).minStockQty = roundQty(min);
    syncCatalogStockMirror(db, existing);
    return;
  }
  const product: Product = {
    id: productId,
    storeId,
    sku,
    nameHy,
    nameRu,
    adgCode,
    dep: Number(payload.dep ?? 1) || 1,
    unit: String(payload.unit ?? "հատ"),
    salePriceAmd: Number(payload.salePriceAmd ?? 0),
    costPriceAmd: payload.costPriceAmd == null ? null : Number(payload.costPriceAmd),
    stockQty: Number(payload.stockQty ?? 0),
    minStockQty: Number(payload.minStockQty ?? 0),
    weightPlu: payload.weightPlu == null ? null : String(payload.weightPlu),
    tillCode: freeTillCode(db, storeId, productId, payload.tillCode),
    brand: cleanBrand(payload.brand) || cleanBrand(knownBrand([], barcodes, nameRu, nameHy)),
    isActive: true,
    isQuickTile: payload.isQuickTile === undefined ? suggestQuickTile(barcodes) : Boolean(payload.isQuickTile),
    barcodes,
    updatedAt: nowIso(),
  };
  db.products.push(product);
  seedBranchStockForProduct(db, storeId, product, branchId);
  syncCatalogStockMirror(db, product);
}

/** Что понимает это облако: касса сверяется со списком, прежде чем отправлять новые виды событий. */
export const CLOUD_FEATURES: string[] = [CLOUD_FEATURE_STOCK];
const PULL_OVERLAP_MS = 2 * 60_000;

/** Касса, которая столько не выходила на связь, аппаратом уже не пользуется. */
const TILL_ACTIVE_MS = 14 * 24 * 3_600_000;
const DEVICE_ASK_MAX = 50;

/** Вопрос кассы про чеки, найденные в ՀԴՄ: «31008940:102,103». */
export function parseDeviceAsk(value: string | null): Array<{ crn: string; rseq: number }> {
  const [, crn = "", list = ""] = /^([\w-]{1,32}):([\d,]*)$/.exec(value ?? "") ?? [];
  return [...new Set(list.split(",").map(Number))].filter((rseq) => Number.isSafeInteger(rseq) && rseq > 0 && rseq < 2 ** 31).slice(0, DEVICE_ASK_MAX).map((rseq) => ({ crn, rseq }));
}

/**
 * С одним ՀԴՄ могут работать компьютер и телефон. Чек, найденный в аппарате, мог пробить сосед,
 * поэтому касса спрашивает, какие номера уже записаны и какая она по очереди.
 */
function deviceAnswer(db: Awaited<ReturnType<typeof readDb>>, terminal: Terminal, ask: Array<{ crn: string; rseq: number }>) {
  const alive = Date.now() - TILL_ACTIVE_MS;
  const tills = db.terminals
    .filter((t) => t.branchId === terminal.branchId && t.deviceId && (t.id === terminal.id || Date.parse(t.lastSeenAt ?? t.boundAt ?? "") > alive))
    .map((t) => t.id)
    .sort();
  const known = ask.filter((q) => [...db.receipts, ...db.advances].some((r) => r.storeId === terminal.storeId && r.hdmCrn === q.crn && r.hdmRseq === q.rseq)).map((q) => q.rseq);
  return { tills: tills.length, turn: tills.indexOf(terminal.id), asked: ask.map((q) => q.rseq), known };
}

export async function pullCatalog(
  storeId: string,
  since?: string,
  meta?: { deviceId?: string; branchId?: string; terminalId?: string; catalogVersion?: string; discountsVersion?: string; ordersVersion?: string; deviceAsk?: Array<{ crn: string; rseq: number }> }
) {
  // время до чтения базы, а выборка с запасом: правка, которая сохранялась в этот момент, не потеряется
  const serverTime = nowIso();
  await ensureMasterCatalogSeeded();
  const sinceMs = since ? Date.parse(since) : NaN;
  const from = Number.isFinite(sinceMs) ? new Date(sinceMs - PULL_OVERLAP_MS).toISOString() : "";
  const db = await readDb({ store: storeId, products: { updatedFrom: from }, deliveries: { latest: { limit: DELIVERIES_SHOWN, kind: "receive", from } }, sales: { fiscal: meta?.deviceAsk ?? [] }, ...(meta?.ordersVersion === undefined ? {} : { orders: true as const, recipes: true as const }) });
  const owner = db.stores.find((s) => s.id === storeId);
  if (owner) assertStoreActive(owner);
  let terminal: Terminal | undefined;
  if (meta?.deviceId) {
    try {
      terminal = requireBoundDevice(db, storeId, meta.deviceId, meta.branchId);
    } catch (error) {
      fromChain(error);
    }
  }
  const branchId = terminal?.branchId ?? (meta?.branchId ? operationalBranchId(db, storeId, meta.branchId) : defaultBranch(db, storeId)?.id);
  const products = await withTillCodes(
    storeId,
    db.products.filter((p) => p.storeId === storeId && p.updatedAt >= from).map((p) => overlayProduct(db, p, branchId ?? "all"))
  );
  // сырьё на кассе не продаётся. Для кассы это то же, что удалённый товар: так понимают и старые программы
  const shown = products.map((p) => (p.isMaterial ? { ...p, isActive: false } : p));
  const store = owner;
  const catalogVersion = await masterCatalogVersion();
  // общая база отдаётся только когда изменилась: это тысячи строк, а касса спрашивает каждые 15 секунд
  const catalog = meta?.catalogVersion === catalogVersion ? [] : (await readDb({ catalog: "all" })).masterCatalog;
  const branch = branchId ? getBranch(db, storeId, branchId) : defaultBranch(db, storeId);
  const resolvedTerminal = terminal ?? (branch ? db.terminals.find((t) => t.branchId === branch.id) : await getTerminal(storeId));
  return {
    store,
    branch: branch ?? null,
    branches: listBranches(db, storeId),
    terminal: resolvedTerminal ? { ...resolvedTerminal, useExtPOS: resolvedTerminal.useExtPOS } : null,
    products: shown,
    staff: db.users.filter((u) => u.storeId === storeId).map(desktopStaff),
    catalogVersion,
    masterCatalog: catalog.map((item) => ({
      id: item.id,
      barcode: item.barcode,
      nameHy: item.nameHy,
      nameRu: item.nameRu,
      unit: item.unit,
      atgCode: item.atgCode,
      categoryHy: item.categoryHy,
      categoryRu: item.categoryRu,
      industry: item.industry,
      defaultQuickTile: item.defaultQuickTile,
      brand: item.brand,
    })),
    /** Новые поставщики с прошлой сверки: касса подсказывает их при приёмке. */
    suppliers: [...new Set(db.deliveries.map((d) => d.supplier).filter(Boolean))],
    features: CLOUD_FEATURES,
    /** Правила скидок и карты. Старая касса о них не спрашивает, новая получает их, только когда что-то изменилось. */
    discounts: meta?.discountsVersion === undefined ? null : await tillDiscounts(storeId, meta.discountsVersion),
    /** Заказы точки с авансами: как и скидки, только когда что-то изменилось. */
    orders: meta?.ordersVersion === undefined ? null : tillOrders(db, owner, branchId, meta.ordersVersion, await customerDebts(storeId)),
    device: terminal ? deviceAnswer(db, terminal, meta?.deviceAsk ?? []) : null,
    serverTime,
  };
}

export async function desktopBootstrap(storeId: string, deviceId?: string) {
  const catalog = await pullCatalog(storeId, undefined, { deviceId });
  const store = await getStore(storeId);
  return {
    ...catalog,
    syncToken: store?.syncToken,
    staff: await listDesktopStaff(storeId),
  };
}

/**
 * Загрузка товаров файлом: либо весь файл, либо ничего. Товар узнаём по артикулу, затем по штрихкоду,
 * а если в строке нет ни того ни другого, то по названию.
 */
export async function importProducts(
  storeId: string,
  rows: ImportRow[],
  branchId?: string | null
): Promise<{ created: number; updated: number; products: Product[] }> {
  await ensureMasterCatalogSeeded();
  const barcodes = rows.flatMap((row) => (row.barcode ? [row.barcode] : []));
  return mutateDb({ store: storeId, products: "all", catalog: { barcodes } }, (db) => {
    const store = db.stores.find((s) => s.id === storeId);
    if (!store) throw new DomainError("not_found", 404);
    const bySku = new Map<string, Product>();
    const byBarcode = new Map<string, Product>();
    const byName = new Map<string, Product>();
    const nameKey = (name: string) => name.trim().toLowerCase();
    const remember = (p: Product) => {
      bySku.set(p.sku, p);
      if (!p.isActive) return;
      for (const code of p.barcodes) byBarcode.set(code, p);
      byName.set(nameKey(p.nameHy), p);
    };
    for (const p of db.products) if (p.storeId === storeId) remember(p);
    let created = 0;
    let nextSku = 1;
    const products = rows.map((row) => {
      const known =
        (row.sku ? bySku.get(row.sku) : undefined) ??
        (row.barcode ? byBarcode.get(row.barcode) : undefined) ??
        (!row.sku && !row.barcode ? byName.get(nameKey(row.nameHy)) : undefined);
      if (!known) created += 1;
      let sku = row.sku || known?.sku || row.barcode || "";
      while (!sku) {
        const candidate = `IMP-${nextSku++}`;
        if (!bySku.has(candidate)) sku = candidate;
      }
      const saved = upsertProductInDb(
        db,
        storeId,
        {
          ...(known ? { id: known.id } : {}),
          sku,
          nameHy: row.nameHy,
          nameRu: row.nameRu || row.nameHy,
          adgCode: row.adgCode,
          salePriceAmd: row.price,
          ...(row.unit || !known ? { unit: row.unit ?? "հատ" } : {}),
          ...(row.brand ? { brand: row.brand } : {}),
          ...(row.barcode ? { barcodes: [...new Set([...(known?.barcodes ?? []), row.barcode])] } : {}),
          stockQty: row.qty ?? 0,
          ...(row.costPrice != null ? { costPriceAmd: row.costPrice } : {}),
          ...(row.wholesalePrice != null ? { wholesalePriceAmd: row.wholesalePrice } : {}),
          ...(row.wholesaleFrom != null ? { wholesaleFromQty: row.wholesaleFrom } : {}),
          dep: known?.dep ?? store.defaultDep ?? 1,
        },
        branchId
      );
      remember(db.products.find((p) => p.id === saved.id)!);
      return saved;
    });
    const codes = giveTillCodes(db, storeId);
    return { created, updated: products.length - created, products: products.map((p) => (codes.has(p.id) ? { ...p, tillCode: codes.get(p.id)! } : p)) };
  });
}
