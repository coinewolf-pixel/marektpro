import type { Locale, Role } from "@marketpro/shared";

export type PaymentMethod = "cash" | "card" | "idram" | "mixed";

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
  weightPlu: string | null;
  isActive: boolean;
  barcodes: string[];
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  nameHy: string;
  nameRu: string;
  role: Role;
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
}

export interface ReceiptRecord {
  id: string;
  idempotencyKey: string;
  shiftId: string;
  type: "sale" | "return";
  originalReceiptId: string | null;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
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
  hdmSimulation: boolean;
  scalesComPort: string;
  scalesBaudRate: number;
  scalesSimulation: boolean;
  printerHost: string;
  printerPort: number;
  printerSimulation: boolean;
  lastSyncAt: string | null;
}

export interface SyncStatus {
  online: boolean;
  pendingOutboxCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  syncing: boolean;
}

export interface HardwareStatus {
  scanner: "ready" | "idle";
  scales: "ready" | "simulation" | "offline";
  hdm: "ready" | "simulation" | "offline";
  printer: "ready" | "simulation" | "offline";
}

export interface CheckoutInput {
  items: CartLine[];
  paymentMethod: PaymentMethod;
  cashAmd: number;
  cardAmd: number;
  tenderedAmd: number;
  partnerTin?: string | null;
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

export interface ReturnInput {
  originalReceiptId: string;
  items: Array<{ rpid: number; quantity: number }>;
  preferredMethod?: "proportional" | "cash" | "card";
}

export interface SessionState {
  user: UserRecord;
  shift: ShiftRecord | null;
  settings: DesktopSettings;
}

export interface ClassifierHit {
  code: string;
  kind: "goods" | "service";
  nameHy: string;
  nameRu: string;
}
