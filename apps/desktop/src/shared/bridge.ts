import type {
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
  ProductRecord,
  ReceiptRecord,
  ReturnInput,
  SessionState,
  StockReceiveInput,
  SyncStatus,
  UserRecord,
} from "./types.js";

export interface MarketProBridge {
  getSession(): Promise<SessionState & { users: UserRecord[] }>;
  login(userId: string, pin: string): Promise<UserRecord>;
  unlockPin(pin: string, userId?: string): Promise<UserRecord>;
  setPin(pin: string): Promise<UserRecord>;
  logout(): Promise<SessionState & { users: UserRecord[] }>;
  unbindAccount(): Promise<SessionState & { users: UserRecord[] }>;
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
  openCloudPage(page: "forgot" | "register", cloudUrl?: string): Promise<void>;
  listProducts(): Promise<ProductRecord[]>;
  searchProducts(query: string): Promise<ProductRecord[]>;
  scanBarcode(barcode: string): Promise<{ product: ProductRecord; qty: number; isWeight: boolean } | null>;
  saveProduct(input: unknown): Promise<ProductRecord>;
  deleteProduct(id: string): Promise<void>;
  receiveStock(input: StockReceiveInput): Promise<ProductRecord[]>;
  searchClassifiers(query: string): Promise<ClassifierHit[]>;
  suggestClassifiers(nameHy: string, nameRu: string): Promise<ClassifierHit[]>;
  searchMasterCatalog(query: string, searchAll?: boolean): Promise<import("./types.js").MasterCatalogHit[]>;
  listQueues(): Promise<HeldQueueRecord[]>;
  saveQueue(slot: number, items: CartLine[]): Promise<HeldQueueRecord>;
  listReceipts(): Promise<ReceiptRecord[]>;
  checkoutSale(input: CheckoutInput): Promise<CheckoutResult>;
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
  saveSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  getHardwareStatus(): Promise<HardwareStatus>;
  readScaleWeight(): Promise<{ weightKg: number; stable: boolean }>;
  printLabels(items: Array<{ productId: string; copies: number }>): Promise<void>;
  listPrinters(): Promise<string[]>;
  testLabel(target: { printer: string; size: string }): Promise<void>;
  testHdm(target?: { host?: string; port?: number }): Promise<HdmTestResult>;
  spyStart(): Promise<{ running: boolean; port: number }>;
  spyStop(): Promise<void>;
  diagSimpleCash(): Promise<string>;
  diagCashMatrix(): Promise<string>;
  spyState(): Promise<{ running: boolean; entries: Array<{ at: string; dir: string; op: number; code?: number; json: string }> }>;
  getLocalNetworkInfo(): Promise<LocalNetworkInfo>;
  discoverHdm(port?: number): Promise<HdmDiscoverHit[]>;
  getSyncStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
}
