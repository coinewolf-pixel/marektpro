import type { Locale, Role, ShopOrder, TillAccess } from "@marketpro/shared";

export type PaymentMethod = "cash" | "card" | "idram" | "mixed" | "credit";

export interface CartLine {
  productId: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  dep: number;
  unit: string;
  qty: number;
  unitPriceAmd: number;
  discountPct: number;
  lineTotalAmd: number;
  /** Считанные коды маркировки, по одному на единицу. */
  marks?: string[];
  /** Для этого товара касса ждёт код у каждой единицы. */
  marked?: boolean;
  /** Почему такая скидка: `DiscountBy`. */
  discountBy?: string;
  /** Строка идёт по этой оптовой цене. */
  wholesaleAmd?: number;
  /** Карта покупателя: хранится в строках отложенного чека. */
  cardId?: string;
  /** Строка пришла из этого заказа. */
  orderId?: string;
}

export interface ProductRecord {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  dep: number;
  unit: string;
  salePriceAmd: number;
  costPriceAmd: number | null;
  stockQty: number;
  minStockQty: number;
  weightPlu: string | null;
  /** Короткий код на кассе. `null`: кабинет его ещё не прислал, пустая строка: коду не быть. */
  tillCode?: string | null;
  /** Фирма или марка. */
  brand: string;
  isActive: boolean;
  isQuickTile: boolean;
  barcodes: string[];
  /** Товар уже продавали с кодом маркировки: касса ждёт код у каждой единицы. */
  marked?: boolean;
  updatedAt: string;
}

export interface StockReceiveInput {
  /** Ключ приёмки: повтор с тем же ключом остаток не меняет. */
  batchId?: string;
  lines: Array<{ productId: string; qty: number; costPriceAmd?: number | null; expiresOn?: string | null }>;
  delivery?: import("@marketpro/shared").DeliveryInfo;
}

export interface DeliveryRecord {
  id: string;
  supplier: string;
  number: string;
  invoiceDate: string | null;
  /** null: роль не видит закупочных цен. */
  totalAmd: number | null;
  lines: Array<{ productId: string; nameHy: string; nameRu: string; unit: string; qty: number; costPriceAmd: number | null }>;
  createdAt: string;
}

export interface MasterCatalogHit {
  id: string;
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  categoryHy: string;
  categoryRu: string;
  industry: string;
  defaultQuickTile: boolean;
  brand?: string;
  /** Откуда данные: из базы магазинов или из открытой базы штрихкодов (приходит только с сайта). */
  source?: string;
}

/** Ответ на штрихкод. `asked: false`: на кассе кода нет, а сайт спросить не удалось. */
export interface BarcodeAnswer {
  hit: MasterCatalogHit | null;
  asked: boolean;
  /** Коды других товаров этой фирмы, когда код самого товара неизвестен. */
  near?: ClassifierHit[];
}

export interface UserRecord {
  id: string;
  nameHy: string;
  nameRu: string;
  role: Role;
  hasPin: boolean;
}

export interface ShiftRecord {
  id: string;
  cashierId: string;
  openedAt: string;
  closedAt: string | null;
  openingCashAmd: number;
  closingCashAmd: number | null;
  zReportFiscal: string | null;
  status: "open" | "closed";
}

/** Итоги открытой смены по кассе: те же суммы, что печатает ՀԴՄ, плюс наличные в ящике. */
export interface ShiftTotals {
  salesCount: number;
  salesAmd: number;
  cashSalesAmd: number;
  cardSalesAmd: number;
  returnsCount: number;
  returnsAmd: number;
  cashReturnsAmd: number;
  cardReturnsAmd: number;
  cashInAmd: number;
  cashOutAmd: number;
  /** Авансы за вычетом возвращённых: в продажи они попадут, когда заказ выдадут. */
  advancesCount: number;
  advancesCashAmd: number;
  advancesCardAmd: number;
  expectedCashAmd: number;
}

export interface ReceiptItemRecord {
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
  /** Коды маркировки проданных единиц, которые ещё не вернули. */
  marks?: string[];
}

export interface ReceiptRecord {
  id: string;
  idempotencyKey: string;
  shiftId: string;
  /** advance: чек «Կանխավճար», товаров в нём нет. */
  type: "sale" | "return" | "advance" | "advance_return";
  originalReceiptId: string | null;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  /** Закрыто авансом: cash + card + prepaid = total. */
  prepaidAmd: number;
  orderId: string | null;
  /** Отпущено в долг; вместе с остальными видами оплаты это сумма чека. */
  creditAmd: number;
  customerId: string | null;
  useExtPos: boolean;
  hdmCrn: string | null;
  hdmRseq: number | null;
  hdmFiscal: string | null;
  createdAt: string;
  items: ReceiptItemRecord[];
}

export interface HeldQueueRecord {
  slot: number;
  label: string;
  items: CartLine[];
  updatedAt: string;
}

export interface DesktopSettings {
  locale: Locale;
  cloudUrl: string;
  apiToken: string;
  storeId: string;
  storePublicId: string;
  branchId: string;
  terminalId: string;
  terminalPublicId: string;
  terminalToken: string;
  deviceId: string;
  hdmHost: string;
  hdmPort: number;
  hdmPassword: string;
  hdmCashier: number;
  hdmPin: string;
  hdmCrn: string;
  useExtPOS: boolean;
  /** Наличные уходят в поле «частичная оплата» (для аппаратов, отклоняющих paidAmount кодом 188). По умолчанию выкл. */
  cashViaPartial: boolean;
  /** Чеки, пробитые прямо на ՀԴՄ, касса записывает сама, как только аппарат их отдаёт. По умолчанию включено. */
  deviceSalesLive: boolean;
  scalesComPort: string;
  scalesBaudRate: number;
  /** Чековый принтер и денежный ящик в сети магазина. Пусто: их нет. */
  printerHost: string;
  printerPort: number;
  /** Принтер этикеток, установленный в Windows (USB или сеть). Пусто: ценники печатает чековый принтер. */
  labelPrinter: string;
  labelSize: string;
  lastSyncAt: string | null;
  sessionToken: string;
  boundEmail: string;
  industries: string[];
  allIndustries: boolean;
}

export interface SyncStatus {
  online: boolean;
  pendingOutboxCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  notice: string | null;
  syncing: boolean;
  /** Оплата MarketPro: предупредить или закрыть; null, если всё оплачено. */
  access: TillAccess | null;
}

export interface HardwareStatus {
  hdm: "ready" | "idle" | "offline" | "missing";
}

/** Чёрно-белая картинка для чекового принтера: один бит на точку, base64. */
export interface PrintImage {
  width: number;
  height: number;
  bits: string;
}

/** Ценник, который печатает чековый принтер: текст рисует экран. */
export interface SlipTag {
  name: string;
  priceAmd: number;
  unit: string;
  adgCode: string;
  barcode: string;
  copies: number;
}

export interface LocalIpv4InterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  cidr: string;
  subnetPrefix: string;
  prefixLength: number;
}

export interface LocalNetworkInfo {
  interfaces: LocalIpv4InterfaceInfo[];
  suggestedHdmHost: string;
}

export interface HdmDiscoverHit {
  ip: string;
  port: number;
  latencyMs: number;
}

export type HdmTestCode = "ok" | "empty_host" | "timeout" | "error";

export interface HdmTestResult {
  ok: boolean;
  code: HdmTestCode;
  detail: string;
}

export interface CheckoutInput {
  items: CartLine[];
  paymentMethod: PaymentMethod;
  cashAmd: number;
  cardAmd: number;
  tenderedAmd: number;
  partnerTin?: string | null;
  customerId?: string | null;
  /** Выдаём этот заказ: его аванс засчитывается в чек. */
  orderId?: string | null;
  /** Способ `credit`: сколько покупатель останется должен, остальное он платит наличными. */
  creditAmd?: number;
}

export interface CheckoutResult {
  receipt: ReceiptRecord;
  tenderedAmd: number;
  changeAmd: number;
  fiscal: {
    rseq: number;
    crn: string;
    fiscal: string;
    total: number;
  };
}

/** Что нашёл скан на кассе. */
export interface ScanMatch {
  product: ProductRecord;
  qty: number;
  isWeight: boolean;
  /** Код маркировки, если считали его, а не обычный штрихкод. */
  mark?: string;
  /** Этот код уже продан, и его не возвращали. */
  markSoldAt?: string;
}

/** Запись журнала ошибок. */
export interface TillProblem {
  id: string;
  area: string;
  message: string;
  userName: string;
  amountAmd: number | null;
  times: number;
  createdAt: string;
  lastAt: string;
}

export interface PendingSale {
  items: CartLine[];
  cashAmd: number;
  cardAmd: number;
  useExtPOS: boolean;
  cashierId: string;
  idempotencyKey?: string;
  customerId?: string | null;
  orderId?: string | null;
  prepaidAmd?: number;
  creditAmd?: number;
}

/** Деньги без товара: аванс за заказ или оплата долга (тогда `orderId` пуст). */
export interface PendingAdvance {
  orderId: string | null;
  customerId: string | null;
  cashAmd: number;
  cardAmd: number;
  useExtPOS: boolean;
  cashierId: string;
}

export interface PendingAdvanceReturn {
  orderId: string | null;
  customerId: string | null;
  /** Чек аванса или оплаты долга. */
  receiptId: string;
  cashAmd: number;
  cardAmd: number;
  useExtPOS: boolean;
}

export type FiscalJob =
  | { kind: "sale"; payload: PendingSale }
  | { kind: "return"; payload: PendingReturn }
  | { kind: "advance"; payload: PendingAdvance }
  | { kind: "advance_return"; payload: PendingAdvanceReturn };

export interface AdvanceInput {
  orderId: string;
  method: "cash" | "card";
  amountAmd: number;
}

export interface DebtPayment {
  customerId: string;
  method: "cash" | "card";
  amountAmd: number;
}

export interface OrderAnswer {
  order: ShopOrder;
  /** Чек аванса или его возврата. */
  receipt?: ReceiptRecord;
}

export type PendingReturn = ReturnInput & { useExtPOS: boolean };

/** Чек отправлен на ՀԴՄ, подтверждения нет. */
export type PendingFiscal = {
  id: string;
  status: "sending" | "unconfirmed";
  totalAmd: number;
  crn: string;
  afterRseq: number;
  createdAt: string;
} & FiscalJob;

export interface ReturnInput {
  originalReceiptId: string;
  items: Array<{ rpid: number; quantity: number; marks?: string[] }>;
  preferredMethod?: "proportional" | "cash" | "card";
}

export type DesktopGate = "activate" | "pin" | "set-pin" | "pos";

export interface SessionState {
  user: UserRecord | null;
  shift: ShiftRecord | null;
  settings: DesktopSettings;
  bound: boolean;
  gate: DesktopGate;
}

/** Новый магазин с кассы или телефона. */
export interface RegisterInput {
  storeName: string;
  ownerName: string;
  email: string;
  password: string;
  phone: string;
  consent: boolean;
  /** На этом языке магазину пойдут письма. */
  locale: Locale;
  cloudUrl: string;
}

export interface DesktopLoginResult {
  token: string;
  user: { id: string; name: string; role: Role; email: string | null };
  store: { id: string; publicId: string; name: string };
  branches: Array<{ id: string; publicId: string; name: string }>;
  terminals: Array<{
    id: string;
    publicId: string;
    name: string;
    branchId: string;
    status: string;
    deviceId: string | null;
  }>;
}

export interface BootstrapStaff {
  id: string;
  nameHy: string;
  nameRu: string;
  role: Role;
  pinHash: string | null;
}

export interface ClassifierHit {
  code: string;
  kind: "goods" | "service";
  nameHy: string;
  nameRu: string;
}

export interface SupportContacts {
  phone: string;
  whatsapp: string;
  telegram: string;
  email: string;
}

/** Установленная программа удалённой помощи; номер известен не у каждой. */
export interface RemoteTool {
  id: "anydesk" | "teamviewer" | "rustdesk";
  name: string;
  number: string;
}

export interface HelpInfo {
  contacts: SupportContacts;
  tools: RemoteTool[];
  windows: boolean;
  version: string;
  store: string;
  ip: string;
}

/** Чек, пробитый прямо на ՀԴՄ, как его видит владелец перед добавлением. */
export interface DeviceSaleRow {
  rseq: number;
  kind: "sale" | "return" | "prepayment" | "unreadable";
  createdAt: string;
  totalAmd: number;
  lines: Array<{ name: string; qty: number; unit: string; totalAmd: number; known: boolean }>;
  /** ready: добавится; остальное объясняет, почему нет. */
  state: "ready" | "simple" | "prepayment" | "returnUnknown" | "noCode" | "unreadable";
}

/** Живая связь с ՀԴՄ, как её видит владелец. */
export interface DeviceSalesStatus {
  state: "ok" | "waiting" | "off" | "noDevice" | "noShift" | "noReceipt" | "noAnswer";
  /** Время последней удачной проверки, мс. */
  checkedAt: number;
  /** Пробиты до открытия смены: сами не записываются, их мог пробить другой компьютер. */
  old: { from: number; to: number } | null;
}

/** Чек с аппарата, который касса только что записала сама. */
export interface DeviceSaleNews {
  added: Array<{ rseq: number; totalAmd: number }>;
  /** Прочитан, но записать не вышло: причина в «Ошибках». */
  left: number[];
}

export interface DeviceSalesPage {
  from: number;
  upTo: number;
  /** Прочитано не всё: после добавления нажать ещё раз. */
  more: boolean;
  rows: DeviceSaleRow[];
}

export interface DeviceSalesResult {
  added: number;
  /** Сколько новых товаров появилось из чеков. */
  products: number;
  /** Номера чеков, которые добавить не вышло. */
  left: number[];
}
