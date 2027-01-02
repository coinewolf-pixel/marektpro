import type { CabinetPage, CloudPage } from "./cloud-url";
import type { OrderDraft, ShopOrder, TillOrders } from "@marketpro/shared";
import type {
  AdvanceInput,
  DebtPayment,
  OrderAnswer,
  CartLine,
  CheckoutInput,
  CheckoutResult,
  ClassifierHit,
  DesktopLoginResult,
  DesktopSettings,
  HardwareStatus,
  HdmDiscoverHit,
  HdmTestResult,
  HeldQueueRecord,
  LocalNetworkInfo,
  PendingFiscal,
  ProductRecord,
  ReceiptRecord,
  ReturnInput,
  ScanMatch,
  SessionState,
  StockReceiveInput,
  SyncStatus,
  TillProblem,
  UserRecord,
} from "./types.js";

export interface MarketProBridge {
  /** Одна и та же касса работает на компьютере и на телефоне. */
  platform: "windows" | "android";
  getSession(): Promise<SessionState & { users: UserRecord[] }>;
  login(userId: string, pin: string): Promise<UserRecord>;
  unlockPin(pin: string, userId?: string): Promise<UserRecord>;
  setPin(pin: string): Promise<UserRecord>;
  logout(): Promise<SessionState & { users: UserRecord[] }>;
  unbindAccount(): Promise<SessionState & { users: UserRecord[] }>;
  /** Регистрация магазина: код уходит на почту, затем с этим кодом создаётся магазин. */
  registerStart(input: import("./types.js").RegisterInput): Promise<void>;
  registerStore(input: import("./types.js").RegisterInput & { code: string }): Promise<void>;
  activateAccount(input: {
    loginId: string;
    password: string;
    cloudUrl?: string;
    branchId?: string;
    terminalId?: string;
  }): Promise<SessionState & { users: UserRecord[]; login?: DesktopLoginResult; needsChoice?: boolean }>;
  bindChoice(input: { branchId: string; terminalId?: string }): Promise<SessionState & { users: UserRecord[] }>;
  getUpdateState(): Promise<import("./update-feed.js").UpdateState>;
  checkUpdate(): Promise<import("./update-feed.js").UpdateState>;
  installUpdate(): Promise<void>;
  onUpdateState(listener: (state: import("./update-feed.js").UpdateState) => void): () => void;
  /** Контакты поддержки и программы удалённой помощи; доступно и до входа. */
  getHelp(): Promise<import("./types.js").HelpInfo>;
  openRemoteTool(id: import("./types.js").RemoteTool["id"]): Promise<void>;
  openHelpLink(link: "anydesk" | "quickAssist"): Promise<void>;
  openCloudPage(page: CloudPage, cloudUrl?: string): Promise<void>;
  /** Кабинет сайта в окне программы. */
  openCabinet(page?: CabinetPage): Promise<void>;
  listProducts(): Promise<ProductRecord[]>;
  scanBarcode(barcode: string): Promise<ScanMatch | null>;
  /** Продажа, в которой продан этот код маркировки. */
  receiptByEmark(scanned: string): Promise<ReceiptRecord | null>;
  saveProduct(input: unknown): Promise<ProductRecord>;
  addReadyGoods(goods: import("@marketpro/shared").ReadyPick[]): Promise<ProductRecord[]>;
  deleteProduct(id: string): Promise<void>;
  /** Товары, которые заканчиваются, самые срочные сверху. */
  stockAlerts(): Promise<Array<import("@marketpro/shared").StockAlert & { productId: string }>>;
  /** Приходы, принятые на этой кассе, и поставщики для подсказки. */
  listDeliveries(): Promise<{ deliveries: import("./types.js").DeliveryRecord[]; suppliers: string[] }>;
  receiveStock(input: StockReceiveInput): Promise<ProductRecord[]>;
  searchClassifiers(query: string): Promise<ClassifierHit[]>;
  suggestClassifiers(nameHy: string, nameRu: string): Promise<ClassifierHit[]>;
  /** Подходящий код, если выбранный противоречит названию. */
  checkClassifier(code: string, nameHy: string, nameRu: string): Promise<ClassifierHit | null>;
  lookupBarcode(barcode: string): Promise<import("./types.js").BarcodeAnswer>;
  searchMasterCatalog(query: string, searchAll?: boolean): Promise<import("./types.js").MasterCatalogHit[]>;
  /** Правила скидок и карты покупателей: хранятся на кассе. */
  discounts(): Promise<import("@marketpro/shared").Discounts>;
  issueCard(input: { name: string; phone: string; code: string }): Promise<import("@marketpro/shared").CustomerCard>;
  listQueues(): Promise<HeldQueueRecord[]>;
  saveQueue(slot: number, items: CartLine[]): Promise<HeldQueueRecord>;
  listReceipts(): Promise<ReceiptRecord[]>;
  orders(): Promise<TillOrders>;
  saveOrder(draft: OrderDraft): Promise<ShopOrder>;
  cancelOrder(id: string): Promise<ShopOrder>;
  /** Печатает чек «Կանխավճար». */
  takeAdvance(input: AdvanceInput): Promise<OrderAnswer>;
  returnAdvance(orderId: string): Promise<OrderAnswer>;
  /** Покупатель платит долг: печатается чек «Կանխավճար». */
  payDebt(input: DebtPayment): Promise<ReceiptRecord>;
  returnDebtPayment(receiptId: string): Promise<ReceiptRecord>;
  checkoutSale(input: CheckoutInput): Promise<CheckoutResult>;
  /** Чеки, про которые ՀԴՄ не успел ответить. */
  listPendingFiscal(): Promise<PendingFiscal[]>;
  /** Спрашивает аппарат; напечатанные чеки сразу записывает. */
  recheckPendingFiscal(): Promise<{ left: PendingFiscal[]; printed: string[] }>;
  /** rseq — номер с чека; null — чек не вышел. */
  resolvePendingFiscal(id: string, rseq: number | null): Promise<PendingFiscal[]>;
  /** С какого номера читать чеки, пробитые прямо на ՀԴՄ. */
  deviceSalesStart(): Promise<number>;
  deviceSalesStatus(): Promise<import("./types.js").DeviceSalesStatus>;
  readDeviceSales(from?: number): Promise<import("./types.js").DeviceSalesPage>;
  /** Записывает прочитанное продажами: склад, смена, кабинет. */
  addDeviceSales(): Promise<import("./types.js").DeviceSalesResult>;
  /** Чек, пробитый на аппарате, записан сам. Возвращает отписку. */
  onDeviceSales(listener: (news: import("./types.js").DeviceSaleNews) => void): () => void;
  previewReturn(input: ReturnInput): Promise<unknown>;
  lookupReturn(crn: string, receiptId: string): Promise<unknown>;
  commitReturn(input: ReturnInput): Promise<ReceiptRecord>;
  getShift(): Promise<unknown>;
  openShift(openingCashAmd: number): Promise<unknown>;
  closeShift(closingCashAmd: number): Promise<unknown>;
  /** Без периода: текущая смена. */
  printXReport(period?: { from: number; to: number }): Promise<void>;
  cashOp(isCashIn: boolean, amountAmd: number, description: string): Promise<unknown>;
  getSettings(): Promise<DesktopSettings>;
  saveLocale(locale: import("@marketpro/shared").Locale): Promise<void>;
  saveSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  getHardwareStatus(): Promise<HardwareStatus>;
  readScaleWeight(): Promise<{ weightKg: number; stable: boolean }>;
  /** Проверка весов с ещё не сохранёнными настройками. */
  testScales(target: { comPort: string; baudRate: number }): Promise<{ weightKg: number; stable: boolean }>;
  listSerialPorts(): Promise<Array<{ path: string; name: string }>>;
  printSlip(image: import("./types.js").PrintImage): Promise<void>;
  printTagPage(page: { image: import("./types.js").PrintImage; barcode: string; copies: number }): Promise<void>;
  /** Печатает пробный листок и открывает ящик. */
  testPrinter(target: { host: string; image: import("./types.js").PrintImage }): Promise<void>;
  /** Печатает принтер этикеток; если его нет, возвращает ценники, которые экран рисует для чекового принтера. */
  printLabels(items: Array<{ productId: string; copies: number }>): Promise<import("./types.js").SlipTag[]>;
  listPrinters(): Promise<string[]>;
  testLabel(target: { printer: string; size: string }): Promise<void>;
  testHdm(target?: { host?: string; port?: number }): Promise<HdmTestResult>;
  printTestReceipt(): Promise<{ rseq: number; crn: string; cashAsPartial: boolean }>;
  returnTestReceipt(receipt: { rseq: number; crn: string }): Promise<number>;
  /** Журнал ошибок кассы, новые сверху. */
  listProblems(): Promise<TillProblem[]>;
  getLocalNetworkInfo(): Promise<LocalNetworkInfo>;
  discoverHdm(port?: number): Promise<HdmDiscoverHit[]>;
  getSyncStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
}
