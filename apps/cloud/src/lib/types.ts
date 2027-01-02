import type { ActionChange, ActionKind } from "./action-kinds";
import type { ExpenseKind } from "./money-kinds";
import type { CustomerCard, DiscountRule, Role, ShopOrder } from "@marketpro/shared";
import type { Locale } from "./i18n";
import type { PlanId } from "./legal-config";

export type TaxRegime = "turnover" | "vat" | "micro";
export type SubscriptionStatus = "trial" | "active" | "grace" | "expired";
export type InvoiceStatus = "pending" | "paid" | "cancelled";
export type StockMoveType = "receive" | "writeoff" | "inventory" | "sale" | "return" | "transfer_out" | "transfer_in" | "supplier_return" | "produce_in" | "produce_out";
export type DeliveryKind = "receive" | "count" | "supplier_return" | "transfer" | "production";
export type ReceiptKind = "sale" | "return";
export type BranchFilter = string | "all";
export type StoreStatus = "active" | "suspended";
export type TerminalStatus = "unbound" | "bound" | "disabled";
/** `admin`: новый пароль для /admin. Код магазина с той же почты сюда не подходит, и наоборот. */
export type OtpPurpose = "verify_email" | "login" | "recovery" | "admin" | "accountant";

export interface Organization {
  id: string;
  name: string;
  tin: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  taxRegime: TaxRegime;
  createdAt: string;
}

export interface Store {
  id: string;
  publicId: string;
  code: string;
  organizationId: string;
  name: string;
  address: string | null;
  taxRegime: TaxRegime;
  defaultDep: number;
  industries: string[];
  allIndustries: boolean;
  status: StoreStatus;
  syncToken: string;
  /** Сколько процентов скидки кассир ставит сам. */
  cashierDiscountMax: number;
  /** Скидка карты, выданной на кассе; 0: там карты не выдают. */
  newCardPct: number;
  /** Принимает ли заказы с авансом; `null`: решаем по сфере магазина. */
  takesOrders: boolean | null;
  createdAt: string;
}

export interface Branch {
  id: string;
  publicId: string;
  code: string;
  storeId: string;
  name: string;
  address: string;
  phone: string | null;
  hdmHost: string | null;
  hdmPort: number | null;
  hdmCrn: string | null;
  useExtPOS: boolean;
  hdmUseExtPOS: boolean;
  isDefault: boolean;
  createdAt: string;
}

export interface Terminal {
  id: string;
  publicId: string;
  code: string;
  storeId: string;
  branchId: string;
  name: string;
  bindToken: string;
  deviceId: string | null;
  status: TerminalStatus;
  boundAt: string | null;
  lastSeenAt: string | null;
  lastSyncAt: string | null;
  hdmHost: string | null;
  hdmPort: number | null;
  hdmCrn: string | null;
  useExtPOS: boolean;
  scannerEnabled: boolean;
  scalesEnabled: boolean;
  printerHost: string | null;
  printerPort: number | null;
  hdmConfig: Record<string, unknown> | null;
  createdAt: string;
}

export interface User {
  id: string;
  organizationId: string;
  storeId: string;
  branchId: string | null;
  terminalId: string | null;
  email: string | null;
  phone: string | null;
  name: string;
  role: Role;
  passwordHash: string;
  pinHash: string | null;
  googleId: string | null;
  emailVerified: boolean;
  /** Язык писем: тот, на котором человек пользуется кабинетом. Пока неизвестен, пишем на обоих. */
  locale?: Locale | null;
  createdAt: string;
}

export interface Product {
  id: string;
  storeId: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  dep: number;
  unit: string;
  salePriceAmd: number;
  costPriceAmd: number | null;
  /** Оптовая цена; пусто: опта нет. */
  wholesalePriceAmd?: number | null;
  /** Сырьё: на кассе не продаётся. */
  isMaterial?: boolean;
  /** От скольких единиц опт действует для всех; 0: только для оптовых покупателей. */
  wholesaleFromQty?: number;
  stockQty: number;
  minStockQty: number;
  weightPlu: string | null;
  /** Короткий код на кассе. Товарам без штрихкода ставится сам. */
  tillCode?: string | null;
  /** Фирма или марка. */
  brand: string;
  isActive: boolean;
  isQuickTile: boolean;
  barcodes: string[];
  updatedAt: string;
}

export interface BranchStock {
  branchId: string;
  productId: string;
  stockQty: number;
  quantity: number;
  minStockQty: number;
  salePriceAmd: number | null;
  priceOverride: number | null;
}

export interface Shift {
  id: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashAmd: number;
  closingCashAmd: number | null;
  expectedCashAmd: number | null;
  zReportFiscal: string | null;
}

export interface ReceiptItem {
  id: string;
  receiptId: string;
  rpid: number;
  productId: string;
  productName: string;
  adgCode: string;
  dep: number;
  unit: string;
  qty: number;
  unitPriceAmd: number;
  discountAmd: number;
  lineTotalAmd: number;
  /** Закупочная цена единицы в день продажи; у старых чеков нет. */
  costPriceAmd?: number | null;
  /** Откуда скидка: `DiscountBy`. У старых чеков пусто. */
  discountBy?: string | null;
}

export interface Receipt {
  id: string;
  idempotencyKey: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  shiftId: string;
  type: ReceiptKind;
  originalReceiptId: string | null;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  idramAmd: number;
  useExtPOS: boolean;
  hdmCrn: string | null;
  hdmRseq: number | null;
  hdmFiscal: string | null;
  /** Покупатель с картой. */
  customerId?: string | null;
  /** Закрыто авансом: наличные + карта + аванс = сумма чека. */
  prepaidAmd?: number;
  /** Отпущено в долг этому покупателю. */
  creditAmd?: number;
  orderId?: string | null;
  createdAt: string;
  items: ReceiptItem[];
}

/** Заказ без своих авансов: они лежат в таблице `advances`. */
export interface StoredOrder extends Omit<ShopOrder, "advances"> {
  storeId: string;
  branchId: string;
}

/** Чек «Կանխավճար» или его возврат. В выручку не входит: она появится, когда заказ выдадут. */
export interface Advance {
  /** Он же номер чека на кассе. */
  id: string;
  idempotencyKey: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  shiftId: string;
  orderId: string | null;
  customerId: string | null;
  /** Чек аванса, который вернули. */
  returnOf: string | null;
  cashAmd: number;
  cardAmd: number;
  hdmCrn: string | null;
  hdmRseq: number | null;
  hdmFiscal: string | null;
  createdAt: string;
}

export interface CashOp {
  id: string;
  idempotencyKey: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  shiftId: string;
  isCashIn: boolean;
  amountAmd: number;
  description: string | null;
  createdAt: string;
}

export interface QueueLine {
  productId: string;
  qty: number;
  discountPct: number;
  /** Считанные коды маркировки E-Mark: касса передаст их на ՀԴՄ. */
  marks?: string[];
  /** Почему такая скидка: `DiscountBy`. */
  discountBy?: string;
  /** Строка идёт по этой оптовой цене. В чек попадает только то, что посчитал сервер. */
  wholesaleAmd?: number;
  /** Карта покупателя отложенного чека. */
  cardId?: string;
}

export interface HeldQueue {
  id: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  slot: number;
  label: string;
  cashierId: string;
  items: QueueLine[];
  updatedAt: string;
}

export interface StockMove {
  id: string;
  storeId: string;
  branchId: string;
  productId: string;
  type: StockMoveType;
  qty: number;
  costPriceAmd: number | null;
  note: string | null;
  counterpartBranchId: string | null;
  /** Остаток по учёту до пересчёта, только у `inventory`. */
  beforeQty?: number | null;
  createdAt: string;
}

/** Складской документ: приход, инвентаризация, возврат поставщику или перемещение; его строки лежат в движениях с номером «<id>:<строка>». */
export interface Delivery {
  id: string;
  storeId: string;
  branchId: string;
  supplier: string;
  number: string;
  invoiceDate: string | null;
  totalAmd: number;
  positions: number;
  kind: DeliveryKind;
  /** Только у инвентаризации. */
  surplusAmd: number;
  shortageAmd: number;
  author: string;
  /** Только у перемещения: куда уехал товар. */
  toBranchId?: string | null;
  /** У возврата поставщику: из какого прихода. */
  originalId: string | null;
  /** Строки счёта, которые на склад не идут (доставка, услуги). В `totalAmd` уже входят. */
  otherAmd: number;
  /** Нет у приходов, записанных до появления расчётов с поставщиками: оплачены ли они, неизвестно. */
  inDebt: boolean;
  canceledAt: string | null;
  createdAt: string;
}

export interface Supplier {
  id: string;
  storeId: string;
  name: string;
  /** Название без кавычек, пробелов и регистра: по нему приход находит карточку. */
  key: string;
  tin: string;
  phone: string;
  note: string;
  /** Долг магазина до начала работы в программе; минус: переплата. */
  openingAmd: number;
  createdAt: string;
}

export interface Expense {
  id: string;
  storeId: string;
  /** ГГГГ-ММ-ДД. */
  day: string;
  kind: ExpenseKind;
  amountAmd: number;
  method: "cash" | "bank";
  note: string;
  author: string;
  canceledAt: string | null;
  createdAt: string;
}

/** Деньги ушли, а на что, ещё нужно сказать: списание из выписки банка или изъятие из кассы. */
export interface MoneyLine {
  id: string;
  storeId: string;
  key: string;
  source: "bank" | "till";
  day: string;
  amountAmd: number;
  party: string;
  details: string;
  state: "new" | "expense" | "supplier" | "skip";
  /** Расход или оплата поставщику, которые из неё получились. */
  refId: string | null;
  createdAt: string;
}

/** Скидка, которую касса ставит сама. */
export interface StoredDiscountRule extends DiscountRule {
  storeId: string;
  deletedAt: string | null;
  updatedAt: string;
}

export interface Customer extends CustomerCard {
  storeId: string;
  note: string;
  /** Удалённая карта остаётся: на неё ссылаются чеки. */
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Что уходит на свой товар. */
/** Что напечатать на упаковке. Пустой состав: берём из рецепта. */
export interface RecipeLabel {
  composition: string;
  netto: string;
  note: string;
  maker: string;
}

export interface Recipe {
  id: string;
  storeId: string;
  productId: string;
  /** Сколько готового получается из этих продуктов. */
  yieldQty: number;
  lines: Array<{ productId: string; qty: number }>;
  /** Сколько дней годен готовый товар; null: за сроком не следим. */
  shelfDays: number | null;
  label: RecipeLabel | null;
  deletedAt: string | null;
  updatedAt: string;
}

/** Партия товара со сроком годности. */
export interface ProductBatch {
  id: string;
  storeId: string;
  branchId: string;
  productId: string;
  /** Последний день, ГГГГ-ММ-ДД. */
  expiresOn: string;
  qty: number;
  deliveryId: string | null;
  /** Списали или продали: больше не следим. */
  closedAt: string | null;
  createdAt: string;
}

/** Запись журнала действий: кто и что изменил. */
export interface ActionLog {
  id: string;
  storeId: string;
  branchId: string | null;
  at: string;
  /** Имя на тот день: сотрудника могут потом удалить. Пусто, если действие сделала программа или старая касса. */
  who: string;
  whoId: string | null;
  /** Касса, с которой пришло действие. */
  till: string;
  kind: ActionKind;
  /** Товар, сотрудник, магазин или документ. */
  title: string;
  /** Русское название товара. */
  titleRu: string;
  changes: ActionChange[];
  qty: number;
  unit: string;
  note: string;
  amountAmd: number | null;
}

/** Налог с оборота за квартал: что человек добавил и отметил сам. */
export interface TaxQuarter {
  id: string;
  storeId: string;
  /** Год и номер квартала: 2027-1. */
  quarter: string;
  extraSalesAmd: number;
  extraCostsAmd: number;
  /** Расходы, не использованные в прошлых кварталах. */
  carriedAmd: number;
  /** Виды расходов, на которые есть документы. */
  kinds: ExpenseKind[];
  /** Приход → считать или нет, когда человек решил не так, как программа. */
  marks: Record<string, boolean>;
  author: string;
  updatedAt: string;
  /** Своё производство считается отдельно: у него другая ставка. */
  makeKinds: ExpenseKind[];
  makeExtraSalesAmd: number;
  makeExtraCostsAmd: number;
  makeCarriedAmd: number;
}

/** Какой товар магазина стоит за строкой счёта поставщика. */
export interface SupplierItem {
  id: string;
  storeId: string;
  supplierTin: string;
  /** Название и единица из счёта, без кавычек, пробелов и регистра. */
  itemKey: string;
  productId: string;
  /** Сколько единиц магазина в одной единице счёта. */
  factor: number;
  updatedAt: string;
}

export interface SupplierPayment {
  id: string;
  storeId: string;
  supplierKey: string;
  amountAmd: number;
  method: "cash" | "bank";
  paidOn: string;
  note: string;
  author: string;
  deliveryId: string | null;
  canceledAt: string | null;
  createdAt: string;
}

export interface SyncEvent {
  id: string;
  idempotencyKey: string;
  storeId: string;
  branchId: string;
  terminalId: string;
  deviceId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
  receivedAt: string;
}

export interface Subscription {
  id: string;
  organizationId: string;
  storeId: string;
  planId: PlanId;
  status: SubscriptionStatus;
  seatLimit: number;
  maxBranches: number | null;
  maxTerminals: number | null;
  /** Кассы, оплаченные сверх тарифа. */
  extraTills: number;
  /** Сколько филиалов и касс было в тарифе на день оплаты; действует до `paidUntil`. */
  paidBranches: number | null;
  paidTerminals: number | null;
  paidUntil: string | null;
  trialEndsAt: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  createdAt: string;
}

export interface Invoice {
  id: string;
  organizationId: string;
  storeId: string;
  billNo: string;
  planId: PlanId;
  amountAmd: number;
  /** За сколько месяцев счёт. */
  months: number;
  extraTills: number;
  /** Цена по акции действует до этого времени; `null`: без срока. */
  validUntil: string | null;
  status: InvoiceStatus;
  method: string;
  idramTransId: string | null;
  createdAt: string;
  paidAt: string | null;
  /** Месячная цена с кассами в день счёта: по ней считаются месяцы при отказе от года. У старых счетов пусто. */
  monthlyAmd?: number | null;
  /** С какого дня идёт оплаченный срок. */
  startsAt?: string | null;
  refundAmd?: number | null;
  refundedAt?: string | null;
}

export interface ConsentRecord {
  id: string;
  organizationId: string;
  userId: string;
  offerAccepted: boolean;
  privacyAccepted: boolean;
  acceptedAt: string;
}

export interface EmailOtp {
  id: string;
  email: string;
  codeHash: string;
  purpose: OtpPurpose;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface MasterCatalogItem {
  id: string;
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  category: string;
  categoryHy: string;
  categoryRu: string;
  industry: string;
  defaultQuickTile: boolean;
  brand: string;
  updatedAt: string;
}

export interface PublicMasterCatalogItem {
  id: string;
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  category: string;
  categoryHy: string;
  categoryRu: string;
  industry: string;
  defaultQuickTile: boolean;
  brand: string;
  /** Откуда данные: из общей базы магазинов или из открытой базы штрихкодов. */
  source?: "shops" | import("./open-catalog").OpenCatalogSource;
}

export interface TariffPlan {
  id: string;
  code: string;
  nameHy: string;
  nameRu: string;
  priceAmd: number;
  maxBranches: number;
  maxTerminals: number;
  /** Каждая касса сверх тарифа, драмов в месяц; 0: добавить нельзя. */
  extraTillAmd: number;
  /** Объявленное повышение и день, с которого оно действует. */
  nextPriceAmd: number | null;
  nextExtraTillAmd: number | null;
  nextPriceAt: string | null;
  isActive: boolean;
  sortOrder: number;
  featuresJson: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface DatabaseShape {
  organizations: Organization[];
  stores: Store[];
  branches: Branch[];
  terminals: Terminal[];
  users: User[];
  products: Product[];
  branchStock: BranchStock[];
  shifts: Shift[];
  receipts: Receipt[];
  cashOps: CashOp[];
  queues: HeldQueue[];
  stockMoves: StockMove[];
  deliveries: Delivery[];
  suppliers: Supplier[];
  supplierPayments: SupplierPayment[];
  supplierItems: SupplierItem[];
  expenses: Expense[];
  moneyLines: MoneyLine[];
  taxQuarters: TaxQuarter[];
  /** Операция только дописывает: прочитать журнал можно, попросив его в `scope.actions`. */
  actions: ActionLog[];
  discountRules: StoredDiscountRule[];
  customers: Customer[];
  productBatches: ProductBatch[];
  recipes: Recipe[];
  orders: StoredOrder[];
  advances: Advance[];
  syncEvents: SyncEvent[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  consents: ConsentRecord[];
  emailOtps: EmailOtp[];
  masterCatalog: MasterCatalogItem[];
  tariffPlans: TariffPlan[];
}

export function emptyDatabase(): DatabaseShape {
  return {
    organizations: [],
    stores: [],
    branches: [],
    terminals: [],
    users: [],
    products: [],
    branchStock: [],
    shifts: [],
    receipts: [],
    cashOps: [],
    queues: [],
    stockMoves: [],
    deliveries: [],
    suppliers: [],
    supplierPayments: [],
    supplierItems: [],
    expenses: [],
    moneyLines: [],
    taxQuarters: [],
    actions: [],
    discountRules: [],
    customers: [],
    productBatches: [],
    recipes: [],
    orders: [],
    advances: [],
    syncEvents: [],
    subscriptions: [],
    invoices: [],
    consents: [],
    emailOtps: [],
    masterCatalog: [],
    tariffPlans: [],
  };
}

/** Чего хватает, чтобы решить, пускать ли человека: состояние магазинов и роли сотрудников. */
export interface AccessRows {
  stores: Array<Pick<Store, "id" | "status">>;
  users: Array<Pick<User, "id" | "storeId" | "role">>;
}
