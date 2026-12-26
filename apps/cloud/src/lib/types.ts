import type { Role } from "@marketpro/shared";
import type { PlanId } from "./legal-config";

export type TaxRegime = "turnover" | "vat" | "micro";
export type SubscriptionStatus = "trial" | "active" | "grace" | "expired";
export type InvoiceStatus = "pending" | "paid" | "cancelled";
export type StockMoveType = "receive" | "writeoff" | "inventory" | "sale" | "return";
export type ReceiptKind = "sale" | "return";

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
  organizationId: string;
  name: string;
  address: string | null;
  defaultDep: number;
  syncToken: string;
  createdAt: string;
}

export interface Terminal {
  id: string;
  storeId: string;
  name: string;
  hdmHost: string | null;
  hdmPort: number | null;
  hdmCrn: string | null;
  useExtPOS: boolean;
  scannerEnabled: boolean;
  scalesEnabled: boolean;
  printerHost: string | null;
  printerPort: number | null;
  createdAt: string;
}

export interface User {
  id: string;
  organizationId: string;
  storeId: string;
  email: string | null;
  phone: string | null;
  name: string;
  role: Role;
  passwordHash: string;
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
  stockQty: number;
  minStockQty: number;
  weightPlu: string | null;
  isActive: boolean;
  barcodes: string[];
  updatedAt: string;
}

export interface Shift {
  id: string;
  storeId: string;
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
}

export interface Receipt {
  id: string;
  idempotencyKey: string;
  storeId: string;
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
  createdAt: string;
  items: ReceiptItem[];
}

export interface CashOp {
  id: string;
  idempotencyKey: string;
  storeId: string;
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
}

export interface HeldQueue {
  id: string;
  storeId: string;
  slot: number;
  label: string;
  cashierId: string;
  items: QueueLine[];
  updatedAt: string;
}

export interface StockMove {
  id: string;
  storeId: string;
  productId: string;
  type: StockMoveType;
  qty: number;
  costPriceAmd: number | null;
  note: string | null;
  createdAt: string;
}

export interface SyncEvent {
  id: string;
  idempotencyKey: string;
  storeId: string;
  terminalId: string;
  eventType: string;
  payload: Record<string, unknown>;
  receivedAt: string;
}

export interface Subscription {
  id: string;
  organizationId: string;
  planId: PlanId;
  status: SubscriptionStatus;
  trialEndsAt: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  createdAt: string;
}

export interface Invoice {
  id: string;
  organizationId: string;
  billNo: string;
  planId: PlanId;
  amountAmd: number;
  status: InvoiceStatus;
  method: string;
  idramTransId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface ConsentRecord {
  id: string;
  organizationId: string;
  userId: string;
  offerAccepted: boolean;
  privacyAccepted: boolean;
  acceptedAt: string;
}

export interface DatabaseShape {
  organizations: Organization[];
  stores: Store[];
  terminals: Terminal[];
  users: User[];
  products: Product[];
  shifts: Shift[];
  receipts: Receipt[];
  cashOps: CashOp[];
  queues: HeldQueue[];
  stockMoves: StockMove[];
  syncEvents: SyncEvent[];
  subscriptions: Subscription[];
  invoices: Invoice[];
  consents: ConsentRecord[];
}

export function emptyDatabase(): DatabaseShape {
  return {
    organizations: [],
    stores: [],
    terminals: [],
    users: [],
    products: [],
    shifts: [],
    receipts: [],
    cashOps: [],
    queues: [],
    stockMoves: [],
    syncEvents: [],
    subscriptions: [],
    invoices: [],
    consents: [],
  };
}
