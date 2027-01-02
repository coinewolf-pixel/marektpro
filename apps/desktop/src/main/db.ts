import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { calculateRefundSplit, isValidClassifierCode, type ProblemArea } from "@marketpro/hdm-protocol";
import { MAX_RECEIVE_QTY, classifierDoubt, cleanDelivery, cleanTillCode, deliveryTotal, findReady, generateIdempotencyKey, isRole, needsTillCode, nextTillCode, rankClassifiers, readyPicks, roundQty, SALES_PACE_DAYS, stockAlert, sumMoney, suggestClassifiers, suggestQuickTile, type OutboxEventType, type Role, type StockAlert, type TillAccess, cardByCode, NO_DISCOUNTS, NO_ORDERS, cleanOrder, orderPaid, phoneKey, type CustomerCard, type Discounts, type OrderDraft, type ShopOrder, type TillOrders } from "@marketpro/shared";
import { lineDiscountAmd, lineTotalAmd, roundMoney } from "../shared/money.js";
import { hashPin, isValidCashierPin, verifyPin } from "./pin.js";
import type {
  BootstrapStaff,
  CartLine,
  ClassifierHit,
  DeliveryRecord,
  DesktopSettings,
  MasterCatalogHit,
  HeldQueueRecord,
  FiscalJob,
  PendingAdvance,
  PendingAdvanceReturn,
  PendingFiscal,
  ProductRecord,
  ReceiptRecord,
  ReturnInput,
  ShiftRecord,
  ShiftTotals,
  StockReceiveInput,
  TillProblem,
  UserRecord,
} from "../shared/types.js";

export interface OpenDatabaseOptions {
  dbPath: string;
  schemaPath?: string;
  classifiersDir?: string;
}

const DEFAULT_SETTINGS: DesktopSettings = {
  locale: "hy",
  cloudUrl: "https://marketpro.am",
  apiToken: "",
  storeId: "",
  storePublicId: "",
  branchId: "",
  terminalId: "",
  terminalPublicId: "",
  terminalToken: "",
  deviceId: "",
  hdmHost: "",
  hdmPort: 1025,
  hdmPassword: "",
  hdmCashier: 3,
  hdmPin: "3233",
  hdmCrn: "",
  useExtPOS: false,
  cashViaPartial: false,
  deviceSalesLive: true,
  scalesComPort: "",
  scalesBaudRate: 9600,
  printerHost: "",
  printerPort: 9100,
  labelPrinter: "",
  labelSize: "58x40",
  lastSyncAt: null,
  sessionToken: "",
  boundEmail: "",
  industries: ["grocery"],
  allIndustries: false,
};

const PROBLEM_REPEAT_MS = 10 * 60_000;
const PROBLEMS_KEPT = 500;

function nowIso(): string {
  return new Date().toISOString();
}

function applyStockEffects(start: number, effects: number[]): number {
  return roundQty(effects.reduce((qty, change) => qty + (Number.isFinite(change) ? change : 0), start));
}

function asRows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}

function resolveSchemaPath(explicit?: string): string {
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [
    path.resolve(__dirname, "../../db/schema.sql"),
    path.resolve(__dirname, "../db/schema.sql"),
    path.resolve(process.cwd(), "apps/desktop/db/schema.sql"),
    path.resolve(process.cwd(), "db/schema.sql"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("SQLite schema.sql not found");
}

interface ProductRow {
  id: string;
  sku: string;
  name_hy: string;
  name_ru: string;
  adg_code: string;
  dep: number;
  unit: string;
  sale_price_amd: number;
  cost_price_amd: number | null;
  stock_qty: number;
  weight_plu: string | null;
  till_code: string | null;
  brand: string;
  is_active: number;
  is_quick_tile: number;
  min_stock_qty: number;
  updated_at: string;
}

/** Заказ закрыт так давно, что на кассе он больше не нужен. */
const ORDER_KEPT_MS = 30 * 86_400_000;

const JOURNALED: ReadonlySet<OutboxEventType> = new Set(["PRODUCT_UPSERTED", "PRODUCT_DELETED", "STOCK_MOVED", "CUSTOMER_SAVED"]);

/** Ответ аппарата. `pendingId`: чек уже напечатан, пишем его, даже если смену успели закрыть. */
interface AtDevice {
  fiscal: { rseq: number; crn: string; fiscal: string };
  pendingId?: string;
  createdAt?: string;
}

export class MarketProDb {
  readonly sqlite: Database.Database;

  constructor(private readonly options: OpenDatabaseOptions) {
    fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });
    this.sqlite = new Database(options.dbPath);
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.pragma("foreign_keys = ON");
    const schema = fs.readFileSync(resolveSchemaPath(options.schemaPath), "utf8");
    this.sqlite.exec(schema);
    this.migrateSchema();
    this.seedIfNeeded();
    this.queueStockSnapshot();
    // программу закрыли во время печати: вышел ли чек, ещё предстоит узнать
    this.sqlite.prepare("UPDATE fiscal_pending SET status = 'unconfirmed' WHERE status = 'sending'").run();
  }

  close(): void {
    this.sqlite.close();
  }

  getSettings(): DesktopSettings {
    const rows = this.sqlite.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const merged = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS) as Array<keyof DesktopSettings>) {
      if (map[key] === undefined) continue;
      const raw = map[key];
      const current = merged[key];
      if (typeof current === "boolean") {
        (merged[key] as boolean) = raw === "1" || raw === "true";
      } else if (typeof current === "number") {
        (merged[key] as number) = Number(raw);
      } else if (Array.isArray(current)) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          (merged[key] as string[]) = Array.isArray(parsed) ? parsed.map((v) => String(v)) : raw.split(",").filter(Boolean);
        } catch {
          (merged[key] as string[]) = raw.split(",").filter(Boolean);
        }
      } else if (current === null) {
        (merged[key] as string | null) = raw === "" ? null : raw;
      } else {
        (merged[key] as string) = raw;
      }
    }
    if (!merged.deviceId) {
      merged.deviceId = generateIdempotencyKey();
      this.sqlite
        .prepare("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run("deviceId", merged.deviceId);
    }
    return merged;
  }

  saveSettings(patch: Partial<DesktopSettings>): DesktopSettings {
    const next = { ...this.getSettings(), ...patch };
    const stmt = this.sqlite.prepare(
      "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    );
    const tx = this.sqlite.transaction(() => {
      for (const [key, value] of Object.entries(next)) {
        stmt.run(key, value === null || value === undefined ? "" : Array.isArray(value) ? JSON.stringify(value) : String(value));
      }
    });
    tx();
    return next;
  }

  listUsers(): UserRecord[] {
    const rows = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role, pin, pin_hash FROM users WHERE is_active = 1 ORDER BY role, id")
      .all() as Array<{ id: string; name_hy: string; name_ru: string; role: Role; pin: string; pin_hash: string | null }>;
    return rows.map((r) => this.mapUser(r));
  }

  authenticate(userId: string, pin: string): UserRecord | null {
    const row = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role, pin, pin_hash FROM users WHERE id = ? AND is_active = 1")
      .get(userId) as
      | { id: string; name_hy: string; name_ru: string; role: Role; pin: string; pin_hash: string | null }
      | undefined;
    if (!row) return null;
    if (row.pin_hash) {
      if (!verifyPin(pin, row.pin_hash)) return null;
    } else if (!row.pin || row.pin !== pin) {
      return null;
    }
    return this.mapUser(row);
  }

  authenticatePin(pin: string): UserRecord | null {
    for (const user of this.listUsers()) {
      const match = this.authenticate(user.id, pin);
      if (match) return match;
    }
    return null;
  }

  getUser(userId: string): UserRecord | null {
    const row = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role, pin, pin_hash FROM users WHERE id = ?")
      .get(userId) as
      | { id: string; name_hy: string; name_ru: string; role: Role; pin: string; pin_hash: string | null }
      | undefined;
    return row ? this.mapUser(row) : null;
  }

  /** Сотрудник, если его не убрали. Спрашиваем перед каждым действием, поэтому одним запросом. */
  activeUser(userId: string): UserRecord | null {
    const row = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role, pin, pin_hash FROM users WHERE id = ? AND is_active = 1")
      .get(userId) as { id: string; name_hy: string; name_ru: string; role: Role; pin: string; pin_hash: string | null } | undefined;
    return row ? this.mapUser(row) : null;
  }

  setUserPin(userId: string, pin: string): UserRecord {
    if (!isValidCashierPin(pin)) throw new Error("INVALID_PIN");
    const user = this.getUser(userId);
    if (!user) throw new Error("USER_NOT_FOUND");
    this.sqlite.prepare("UPDATE users SET pin_hash = ?, pin = '' WHERE id = ?").run(hashPin(pin), userId);
    return this.getUser(userId)!;
  }

  replaceStaff(staff: BootstrapStaff[]): void {
    const tx = this.sqlite.transaction(() => {
      this.sqlite.prepare("UPDATE users SET is_active = 0").run();
      const upsert = this.sqlite.prepare(
        `INSERT INTO users (id, name_hy, name_ru, role, pin, pin_hash, is_active)
         VALUES (?, ?, ?, ?, '', ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           name_hy=excluded.name_hy, name_ru=excluded.name_ru, role=excluded.role,
           pin_hash=COALESCE(excluded.pin_hash, users.pin_hash), is_active=1`
      );
      for (const member of staff) {
        const role = isRole(member.role) ? member.role : "cashier";
        upsert.run(member.id, member.nameHy, member.nameRu, role, member.pinHash);
      }
    });
    tx();
  }

  isBound(): boolean {
    const settings = this.getSettings();
    return Boolean(settings.terminalId && settings.apiToken && settings.storeId);
  }

  applyBootstrap(payload: {
    store?: { id?: string; publicId?: string; industries?: string[]; allIndustries?: boolean };
    branch?: { id?: string; publicId?: string; hdmHost?: string | null; hdmPort?: number | null; hdmCrn?: string | null; useExtPOS?: boolean };
    terminal?: {
      id?: string;
      publicId?: string;
      bindToken?: string;
      branchId?: string;
      hdmHost?: string | null;
      hdmPort?: number | null;
      hdmCrn?: string | null;
      useExtPOS?: boolean;
      printerHost?: string | null;
      printerPort?: number | null;
    };
    products?: Array<Partial<ProductRecord> & { id: string }>;
    masterCatalog?: MasterCatalogHit[];
    staff?: BootstrapStaff[];
    settings?: Partial<DesktopSettings>;
  }): DesktopSettings {
    if (payload.staff) this.replaceStaff(payload.staff);
    if (payload.products) {
      this.sqlite.prepare("UPDATE products SET is_active = 0").run();
      this.applyCatalogPull(payload.products);
    }
    if (payload.masterCatalog) this.replaceMasterCatalog(payload.masterCatalog);
    // касса привязана заново: следующая сверка с кабинетом полная, старые остатки не отправляем
    this.setMeta("stockSnapshot", "1");
    this.setMeta("stockSynced", "");
    this.setMeta("catalogCursor", "");
    this.setMeta("masterCatalogVersion", "");
    this.setMeta("discounts", "");
    const terminal = payload.terminal;
    const branch = payload.branch;
    return this.saveSettings({
      storeId: payload.store?.id ?? this.getSettings().storeId,
      storePublicId: payload.store?.publicId ?? this.getSettings().storePublicId,
      branchId: terminal?.branchId ?? branch?.id ?? this.getSettings().branchId,
      terminalId: terminal?.id ?? this.getSettings().terminalId,
      terminalPublicId: terminal?.publicId ?? this.getSettings().terminalPublicId,
      terminalToken: terminal?.bindToken ?? this.getSettings().terminalToken,
      hdmHost: terminal?.hdmHost ?? branch?.hdmHost ?? this.getSettings().hdmHost,
      hdmPort: terminal?.hdmPort ?? branch?.hdmPort ?? this.getSettings().hdmPort,
      hdmCrn: terminal?.hdmCrn ?? branch?.hdmCrn ?? this.getSettings().hdmCrn,
      useExtPOS: terminal?.useExtPOS ?? branch?.useExtPOS ?? this.getSettings().useExtPOS,
      printerHost: terminal?.printerHost ?? this.getSettings().printerHost,
      printerPort: terminal?.printerPort ?? this.getSettings().printerPort,
      lastSyncAt: new Date().toISOString(),
      industries: payload.store?.industries?.length ? payload.store.industries : this.getSettings().industries,
      allIndustries: payload.store?.allIndustries ?? this.getSettings().allIndustries,
      ...payload.settings,
    });
  }

  unbindAccount(): DesktopSettings {
    const deviceId = this.getSettings().deviceId;
    const locale = this.getSettings().locale;
    const cloudUrl = this.getSettings().cloudUrl || "https://marketpro.am";
    const tx = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM users").run();
      this.sqlite.prepare("DELETE FROM product_barcodes").run();
      this.sqlite.prepare("DELETE FROM products").run();
      this.sqlite.prepare("DELETE FROM held_queues").run();
    });
    tx();
    this.sqlite.prepare("DELETE FROM settings").run();
    return this.saveSettings({
      ...DEFAULT_SETTINGS,
      deviceId,
      locale,
      cloudUrl,
    });
  }

  listProducts(includeInactive = false): ProductRecord[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM products ${includeInactive ? "" : "WHERE is_active = 1"} ORDER BY name_hy`)
      .all() as ProductRow[];
    // штрихкоды одним запросом: у большого магазина десять тысяч товаров
    const barcodes = new Map<string, string[]>();
    for (const row of this.sqlite.prepare("SELECT product_id, barcode FROM product_barcodes ORDER BY rowid").all() as Array<{ product_id: string; barcode: string }>) {
      const list = barcodes.get(row.product_id);
      if (list) list.push(row.barcode);
      else barcodes.set(row.product_id, [row.barcode]);
    }
    const marked = new Set((this.sqlite.prepare("SELECT DISTINCT product_id AS id FROM emarks").all() as Array<{ id: string }>).map((row) => row.id));
    return rows.map((row) => this.hydrateProduct(row, barcodes.get(row.id) ?? [], marked.has(row.id)));
  }

  getProduct(id: string): ProductRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM products WHERE id = ?").get(id) as ProductRow | undefined;
    return row ? this.hydrateProduct(row) : null;
  }

  /** Товары, у которых есть хотя бы один из этих штрихкодов. */
  productsWithBarcodes(codes: readonly string[]): ProductRecord[] {
    if (codes.length === 0) return [];
    const rows = this.sqlite
      .prepare(`SELECT DISTINCT p.* FROM products p JOIN product_barcodes b ON b.product_id = p.id WHERE p.is_active = 1 AND b.barcode IN (${codes.map(() => "?").join(", ")}) ORDER BY p.name_hy`)
      .all(...codes) as ProductRow[];
    return rows.map((row) => this.hydrateProduct(row));
  }

  /** Товары с номером на весах: их этикетку узнают по этому номеру. */
  weighedProducts(): ProductRecord[] {
    const rows = this.sqlite.prepare("SELECT * FROM products WHERE is_active = 1 AND weight_plu IS NOT NULL AND weight_plu <> '' ORDER BY name_hy").all() as ProductRow[];
    return rows.map((row) => this.hydrateProduct(row));
  }

  findProductByBarcode(barcode: string): ProductRecord | null {
    const row = this.sqlite
      .prepare(
        `SELECT p.* FROM products p
         JOIN product_barcodes b ON b.product_id = p.id
         WHERE b.barcode = ? AND p.is_active = 1`
      )
      .get(barcode) as ProductRow | undefined;
    return row ? this.hydrateProduct(row) : null;
  }

  findProductByPlu(plu: string): ProductRecord | null {
    const normalized = plu.replace(/^0+/, "") || "0";
    const rows = this.sqlite.prepare("SELECT * FROM products WHERE is_active = 1 AND weight_plu IS NOT NULL").all() as ProductRow[];
    const match = rows.find((r) => (r.weight_plu ?? "").replace(/^0+/, "") === normalized);
    return match ? this.hydrateProduct(match) : null;
  }

  /** Отдел ՀԴՄ у большинства товаров магазина: у нового товара он такой же. */
  usualDep(): number {
    const row = this.sqlite.prepare("SELECT dep FROM products WHERE is_active = 1 GROUP BY dep ORDER BY COUNT(*) DESC, dep LIMIT 1").get() as { dep: number } | undefined;
    return row?.dep ?? 1;
  }

  /** Товары из готового списка: магазин вписал цены, остальное известно. Те, что уже есть, остаются как были. */
  addReadyGoods(raw: unknown): ProductRecord[] {
    const known = this.listProducts();
    const dep = this.usualDep();
    return this.sqlite.transaction(() =>
      readyPicks(raw)
        .filter((good) => !findReady(good, known))
        .map((good) => this.upsertProduct({ ...good, sku: good.nameHy, dep, barcodes: [] }))
    )();
  }

  /** Код товара, который сохраняют на этой кассе: вписанный, прежний или следующий свободный. */
  private ownTillCode(
    id: string,
    input: { tillCode?: string | null; weightPlu?: string | null; adgCode: string; unit: string; barcodes: string[]; isActive?: boolean },
    known: ProductRecord | null
  ): string | null {
    const others = this.sqlite.prepare("SELECT name_hy, name_ru, till_code, weight_plu FROM products WHERE is_active = 1 AND id <> ?").all(id) as Array<
      Pick<ProductRow, "name_hy" | "name_ru" | "till_code" | "weight_plu">
    >;
    const codesOf = (row: (typeof others)[number]) => [cleanTillCode(row.till_code), cleanTillCode(row.weight_plu)];
    if (input.tillCode?.trim()) {
      const code = cleanTillCode(input.tillCode);
      if (!code) throw new Error("invalid_till_code");
      const holder = others.find((row) => codesOf(row).includes(code));
      if (holder) throw new Error(`till_code_taken:${JSON.stringify({ code, hy: holder.name_hy, ru: holder.name_ru || holder.name_hy })}`);
      return code;
    }
    const kept = input.tillCode === undefined ? (known?.tillCode ?? null) : "";
    if (kept || input.isActive === false || cleanTillCode(input.weightPlu) || !needsTillCode(input)) return kept;
    return nextTillCode(input.adgCode, new Set(others.flatMap(codesOf).filter((code): code is string => code !== null)));
  }

  upsertProduct(input: {
    id?: string;
    sku: string;
    nameHy: string;
    nameRu: string;
    adgCode: string;
    dep: number;
    unit: string;
    salePriceAmd: number;
    costPriceAmd?: number | null;
    stockQty?: number;
    /** Не указан: остаётся прежним. */
    minStockQty?: number;
    weightPlu?: string | null;
    /** Не указан: остаётся прежним. */
    tillCode?: string | null;
    /** Не указана: остаётся прежней. */
    brand?: string;
    barcodes: string[];
    isQuickTile?: boolean;
    isActive?: boolean;
    enqueueSync?: boolean;
  }): ProductRecord {
    const id = input.id ?? generateIdempotencyKey();
    const updatedAt = nowIso();
    const barcodes = [...new Set(input.barcodes.map((b) => b.trim()).filter(Boolean))];
    const isQuickTile = input.isQuickTile ?? suggestQuickTile(barcodes);
    const known = this.getProduct(id);
    if (input.enqueueSync !== false) {
      const taken = barcodes.find((code) => (this.findProductByBarcode(code)?.id ?? id) !== id);
      if (taken) throw new Error(`barcode_taken:${taken}`);
    }
    const tillCode = input.enqueueSync === false ? (input.tillCode === undefined ? (known?.tillCode ?? null) : input.tillCode) : this.ownTillCode(id, { ...input, barcodes }, known);
    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO products (id, sku, name_hy, name_ru, adg_code, dep, unit, sale_price_amd, cost_price_amd, stock_qty, min_stock_qty, weight_plu, till_code, brand, is_active, is_quick_tile, updated_at)
           VALUES (@id, @sku, @name_hy, @name_ru, @adg_code, @dep, @unit, @sale_price_amd, @cost_price_amd, @stock_qty, @min_stock_qty, @weight_plu, @till_code, @brand, @is_active, @is_quick_tile, @updated_at)
           ON CONFLICT(id) DO UPDATE SET
             sku=excluded.sku, name_hy=excluded.name_hy, name_ru=excluded.name_ru, adg_code=excluded.adg_code,
             dep=excluded.dep, unit=excluded.unit, sale_price_amd=excluded.sale_price_amd, cost_price_amd=excluded.cost_price_amd,
             min_stock_qty=excluded.min_stock_qty, weight_plu=excluded.weight_plu, till_code=excluded.till_code, brand=excluded.brand, is_active=excluded.is_active,
             is_quick_tile=excluded.is_quick_tile, updated_at=excluded.updated_at`
        )
        .run({
          id,
          sku: input.sku,
          name_hy: input.nameHy,
          name_ru: input.nameRu,
          adg_code: input.adgCode,
          dep: input.dep,
          unit: input.unit,
          sale_price_amd: input.salePriceAmd,
          cost_price_amd: input.costPriceAmd ?? null,
          stock_qty: input.stockQty ?? 0,
          min_stock_qty: Math.max(0, roundQty(Number(input.minStockQty ?? known?.minStockQty ?? 0) || 0)),
          weight_plu: input.weightPlu ?? null,
          till_code: tillCode,
          brand: (input.brand ?? known?.brand ?? "").trim().slice(0, 80),
          is_active: input.isActive === false ? 0 : 1,
          is_quick_tile: isQuickTile ? 1 : 0,
          updated_at: updatedAt,
        });
      this.sqlite.prepare("DELETE FROM product_barcodes WHERE product_id = ?").run(id);
      const insertBarcode = this.sqlite.prepare("INSERT OR REPLACE INTO product_barcodes(barcode, product_id) VALUES (?, ?)");
      for (const barcode of barcodes) {
        insertBarcode.run(barcode, id);
      }
      if (input.enqueueSync !== false) {
        const saved = this.getProduct(id);
        if (saved) {
          this.insertOutbox(generateIdempotencyKey(), "PRODUCT_UPSERTED", { ...saved });
        }
      }
    });
    tx();
    return this.getProduct(id)!;
  }

  /**
   * Приход товара. Остатки и событие для кабинета пишутся одной транзакцией;
   * приёмка с тем же batchId второй раз не проходит.
   */
  receiveStock(input: StockReceiveInput): ProductRecord[] {
    const lines = new Map<string, { product: ProductRecord; qty: number; costPriceAmd?: number; expiresOn?: string }>();
    for (const line of input.lines) {
      const qty = roundQty(Number(line.qty));
      if (!Number.isFinite(qty) || qty <= 0 || qty > MAX_RECEIVE_QTY) throw new Error("invalid_qty");
      const product = this.getProduct(line.productId);
      if (!product || !product.isActive) throw new Error("product_not_found");
      const cost = line.costPriceAmd == null ? undefined : roundMoney(Number(line.costPriceAmd));
      if (cost !== undefined && !(cost >= 0)) throw new Error("invalid_cost");
      const known = lines.get(product.id);
      lines.set(product.id, {
        product,
        qty: roundQty((known?.qty ?? 0) + qty),
        costPriceAmd: cost ?? known?.costPriceAmd,
        expiresOn: (/^\d{4}-\d\d-\d\d$/.test(line.expiresOn ?? "") ? line.expiresOn! : undefined) ?? known?.expiresOn,
      });
    }
    if (lines.size === 0) throw new Error("empty_batch");
    const batchId = input.batchId || generateIdempotencyKey();
    const createdAt = nowIso();
    const delivery = cleanDelivery(input.delivery);
    const taken = [...lines.values()].map(({ product, qty, costPriceAmd }) => ({
      productId: product.id, nameHy: product.nameHy, nameRu: product.nameRu, unit: product.unit, qty, costPriceAmd: costPriceAmd ?? product.costPriceAmd,
    }));
    this.sqlite.transaction(() => {
      if (this.sqlite.prepare("SELECT 1 FROM outbox_events WHERE idempotency_key = ?").get(batchId)) throw new Error("already_received");
      const add = this.sqlite.prepare(
        "UPDATE products SET stock_qty = ROUND(stock_qty + ?, 3), cost_price_amd = COALESCE(?, cost_price_amd), updated_at = ? WHERE id = ?"
      );
      for (const [id, line] of lines) add.run(line.qty, line.costPriceAmd ?? null, createdAt, id);
      this.insertOutbox(batchId, "STOCK_MOVED", {
        batchId,
        type: "receive",
        createdAt,
        delivery,
        lines: [...lines.values()].map(({ product, qty, costPriceAmd, expiresOn }) => ({
          productId: product.id,
          sku: product.sku,
          qty,
          ...(costPriceAmd === undefined ? {} : { costPriceAmd }),
          ...(expiresOn ? { expiresOn } : {}),
        })),
      });
      this.sqlite
        .prepare("INSERT INTO deliveries (id, supplier, number, invoice_date, total_amd, lines_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(batchId, delivery.supplier, delivery.number, delivery.date, deliveryTotal(taken), JSON.stringify(taken), createdAt);
      this.rememberSuppliers([delivery.supplier]);
    })();
    return [...lines.keys()].map((id) => this.getProduct(id)!);
  }

  rememberSuppliers(names: string[]): void {
    const add = this.sqlite.prepare("INSERT OR IGNORE INTO suppliers (name) VALUES (?)");
    for (const name of names) if (name) add.run(name);
  }

  listSuppliers(): string[] {
    return (this.sqlite.prepare("SELECT name FROM suppliers ORDER BY name").all() as Array<{ name: string }>).map((row) => row.name);
  }

  listDeliveries(limit = 50): DeliveryRecord[] {
    const rows = this.sqlite.prepare("SELECT * FROM deliveries ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as Array<{
      id: string; supplier: string; number: string; invoice_date: string | null; total_amd: number; lines_json: string; created_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id, supplier: row.supplier, number: row.number, invoiceDate: row.invoice_date, totalAmd: row.total_amd,
      lines: JSON.parse(row.lines_json) as DeliveryRecord["lines"], createdAt: row.created_at,
    }));
  }

  /** Что заканчивается: по минимуму из карточки и по тому, как товар продаётся на этой кассе. */
  stockAlerts(): Array<StockAlert & { productId: string }> {
    const since = new Date(Date.now() - SALES_PACE_DAYS * 86_400_000).toISOString();
    const sold = new Map(
      (
        this.sqlite
          .prepare(
            `SELECT i.product_id AS id, SUM(i.qty) AS qty, MIN(r.created_at) AS first
             FROM receipts r JOIN receipt_items i ON i.receipt_id = r.id
             WHERE r.created_at >= ? AND r.type = 'sale' GROUP BY i.product_id`
          )
          .all(since) as Array<{ id: string; qty: number; first: string }>
      ).map((row) => [row.id, row])
    );
    const rows = this.sqlite.prepare("SELECT id, stock_qty, min_stock_qty FROM products WHERE is_active = 1").all() as Array<{ id: string; stock_qty: number; min_stock_qty: number }>;
    return rows
      .flatMap((row) => {
        const pace = sold.get(row.id);
        const alert = stockAlert({
          stockQty: row.stock_qty,
          minStockQty: row.min_stock_qty,
          soldQty: pace?.qty ?? 0,
          soldDays: pace ? (Date.now() - Date.parse(pace.first)) / 86_400_000 : 0,
        });
        return alert ? [{ productId: row.id, ...alert }] : [];
      })
      .sort((a, b) => (a.daysLeft ?? 99) - (b.daysLeft ?? 99));
  }

  deleteProduct(productId: string): void {
    this.sqlite.prepare("UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?").run(nowIso(), productId);
    this.insertOutbox(generateIdempotencyKey(), "PRODUCT_DELETED", { id: productId, productId });
  }

  /**
   * Принимает товары из кабинета. С `stock: true` остаток тоже берётся оттуда, а сверху накладывается
   * всё, что касса ещё не отправила (продажи, возвраты, приход), поэтому они не теряются.
   */
  applyCatalogPull(products: Array<Partial<ProductRecord> & { id: string }>, options: { stock?: boolean } = {}): number {
    let updated = 0;
    const tx = this.sqlite.transaction(() => {
      const unsent = options.stock ? this.unsentStockEffects() : new Map<string, number[]>();
      const setStock = this.sqlite.prepare("UPDATE products SET stock_qty = ? WHERE id = ?");
      const retireTwin = this.sqlite.prepare(
        `UPDATE products SET is_active = 0 WHERE sku = ? AND id <> ? AND is_active = 1
         AND NOT EXISTS (SELECT 1 FROM product_barcodes WHERE product_id = products.id)`
      );
      for (const remote of products) {
        const existing = this.getProduct(remote.id);
        this.upsertProduct({
          id: remote.id,
          sku: remote.sku ?? existing?.sku ?? remote.id,
          nameHy: remote.nameHy ?? existing?.nameHy ?? "",
          nameRu: remote.nameRu ?? existing?.nameRu ?? "",
          adgCode: remote.adgCode ?? existing?.adgCode ?? "0406",
          dep: remote.dep ?? existing?.dep ?? 1,
          unit: remote.unit ?? existing?.unit ?? "հատ",
          salePriceAmd: remote.salePriceAmd ?? existing?.salePriceAmd ?? 0,
          costPriceAmd: remote.costPriceAmd ?? existing?.costPriceAmd ?? null,
          stockQty: remote.stockQty ?? 0,
          minStockQty: remote.minStockQty ?? existing?.minStockQty ?? 0,
          weightPlu: remote.weightPlu ?? existing?.weightPlu ?? null,
          tillCode: remote.tillCode === undefined ? undefined : (remote.tillCode ?? ""),
          brand: remote.brand ?? existing?.brand ?? "",
          barcodes: remote.barcodes ?? existing?.barcodes ?? [],
          isQuickTile: remote.isQuickTile ?? existing?.isQuickTile ?? false,
          isActive: remote.isActive ?? true,
          enqueueSync: false,
        });
        // тот же товар завели и в кабинете, и на кассе: остаётся карточка кабинета, её штрихкоды уже перешли к ней
        if (remote.sku && remote.isActive !== false && (!existing || remote.barcodes?.length)) retireTwin.run(remote.sku, remote.id);
        if (options.stock && remote.stockQty !== undefined) {
          setStock.run(applyStockEffects(Number(remote.stockQty) || 0, unsent.get(remote.id) ?? []), remote.id);
        }
        updated += 1;
      }
    });
    tx();
    return updated;
  }

  replaceMasterCatalog(items: MasterCatalogHit[]): void {
    const tx = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM master_catalog").run();
      const insert = this.sqlite.prepare(
        `INSERT INTO master_catalog (id, barcode, name_hy, name_ru, unit, atg_code, category_hy, category_ru, industry, default_quick_tile, brand, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of items) {
        insert.run(
          item.id,
          item.barcode || null,
          item.nameHy,
          item.nameRu,
          item.unit,
          item.atgCode,
          item.categoryHy ?? "",
          item.categoryRu ?? "",
          item.industry || "grocery",
          item.defaultQuickTile ? 1 : 0,
          item.brand ?? "",
          new Date().toISOString()
        );
      }
    });
    tx();
  }

  searchMasterCatalog(query: string, limit = 20, searchAll = false): MasterCatalogHit[] {
    const q = `%${query.trim()}%`;
    const settings = this.getSettings();
    const rows = this.sqlite
      .prepare(
        `SELECT * FROM master_catalog
         WHERE barcode LIKE ? OR name_hy LIKE ? OR name_ru LIKE ? OR atg_code LIKE ? OR category_hy LIKE ? OR category_ru LIKE ? OR industry LIKE ?
         ORDER BY name_hy LIMIT ?`
      )
      .all(q, q, q, q, q, q, q, Math.max(limit * 4, 40)) as Array<{
      id: string;
      barcode: string | null;
      name_hy: string;
      name_ru: string;
      unit: string;
      atg_code: string;
      category_hy: string;
      category_ru: string;
      industry: string;
      default_quick_tile: number;
      brand: string;
    }>;
    return rows
      .filter((row) => searchAll || settings.allIndustries || settings.industries.includes(row.industry || "grocery"))
      .slice(0, limit)
      .map((row) => ({
        id: row.id,
        barcode: row.barcode ?? "",
        nameHy: row.name_hy,
        nameRu: row.name_ru,
        unit: row.unit,
        atgCode: row.atg_code,
        categoryHy: row.category_hy,
        categoryRu: row.category_ru,
        industry: row.industry || "grocery",
        defaultQuickTile: row.default_quick_tile === 1,
        brand: row.brand,
      }));
  }

  getOpenShift(): ShiftRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1").get() as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapShift(row) : null;
  }

  /** Оплата MarketPro, как её сообщил сайт. Хранится в базе: перезапуск программы ничего не меняет. */
  getAccess(): TillAccess | null {
    return JSON.parse(this.getMeta("access") || "null") as TillAccess | null;
  }

  setAccess(access: TillAccess | null): void {
    const next = access ? JSON.stringify(access) : "";
    if (next !== this.getMeta("access")) this.setMeta("access", next);
  }

  openShift(cashierId: string, openingCashAmd: number): ShiftRecord {
    const existing = this.getOpenShift();
    if (existing) return existing;
    if (this.getAccess()?.state === "closed") throw new Error("ACCESS_CLOSED");
    const id = generateIdempotencyKey();
    const openedAt = nowIso();
    const idempotencyKey = generateIdempotencyKey();
    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO shifts (id, cashier_id, opened_at, opening_cash_amd, status)
           VALUES (?, ?, ?, ?, 'open')`
        )
        .run(id, cashierId, openedAt, openingCashAmd);
      this.insertOutbox(idempotencyKey, "SHIFT_OPENED", { shiftId: id, cashierId, openingCashAmd, openedAt });
    });
    tx();
    return this.getOpenShift()!;
  }

  closeShift(closingCashAmd: number, zReportFiscal: string | null): ShiftRecord {
    const shift = this.getOpenShift();
    if (!shift) throw new Error("No open shift");
    const closedAt = nowIso();
    const idempotencyKey = generateIdempotencyKey();
    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `UPDATE shifts SET closed_at = ?, closing_cash_amd = ?, z_report_fiscal = ?, status = 'closed' WHERE id = ?`
        )
        .run(closedAt, closingCashAmd, zReportFiscal, shift.id);
      this.insertOutbox(idempotencyKey, "SHIFT_CLOSED", {
        shiftId: shift.id,
        closingCashAmd,
        zReportFiscal,
        closedAt,
      });
    });
    tx();
    return this.mapShift(this.sqlite.prepare("SELECT * FROM shifts WHERE id = ?").get(shift.id) as Record<string, unknown>);
  }

  recordCashOp(isCashIn: boolean, amountAmd: number, description: string): { id: string; idempotencyKey: string } {
    const shift = this.getOpenShift();
    if (!shift) throw new Error("No open shift");
    if (amountAmd <= 0) throw new Error("Cash amount must be > 0");
    const id = generateIdempotencyKey();
    const idempotencyKey = generateIdempotencyKey();
    const createdAt = nowIso();
    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO cash_ops (id, idempotency_key, shift_id, is_cash_in, amount_amd, description, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, idempotencyKey, shift.id, isCashIn ? 1 : 0, amountAmd, description, createdAt);
      this.insertOutbox(idempotencyKey, "CASH_OP_RECORDED", {
        cashOpId: id,
        shiftId: shift.id,
        isCashIn,
        amountAmd,
        description,
        createdAt,
      });
    });
    tx();
    return { id, idempotencyKey };
  }

  listCashOps(shiftId: string) {
    return this.sqlite.prepare("SELECT * FROM cash_ops WHERE shift_id = ? ORDER BY created_at").all(shiftId);
  }

  /** Когда закрыта прошлая смена: с этого момента считается следующий X/Z-отчёт. */
  lastShiftClosedAt(): string | null {
    const row = this.sqlite.prepare("SELECT closed_at FROM shifts WHERE status = 'closed' AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1").get() as { closed_at: string } | undefined;
    return row?.closed_at ?? null;
  }

  shiftTotals(shiftId: string): ShiftTotals {
    const byType = (type: ReceiptRecord["type"]) =>
      this.sqlite
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(total_amd),0) AS total, COALESCE(SUM(cash_amd),0) AS cash, COALESCE(SUM(card_amd),0) AS card
           FROM receipts WHERE shift_id = ? AND type = ?`
        )
        .get(shiftId, type) as { count: number; total: number; cash: number; card: number };
    const sales = byType("sale");
    const returns = byType("return");
    const taken = byType("advance");
    const given = byType("advance_return");
    const ops = this.sqlite
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN is_cash_in = 1 THEN amount_amd ELSE 0 END),0) AS cashIn,
                COALESCE(SUM(CASE WHEN is_cash_in = 0 THEN amount_amd ELSE 0 END),0) AS cashOut
         FROM cash_ops WHERE shift_id = ?`
      )
      .get(shiftId) as { cashIn: number; cashOut: number };
    const opening = (this.sqlite.prepare("SELECT opening_cash_amd AS cash FROM shifts WHERE id = ?").get(shiftId) as { cash: number } | undefined)?.cash ?? 0;
    return {
      salesCount: sales.count,
      salesAmd: roundMoney(sales.total),
      cashSalesAmd: roundMoney(sales.cash),
      cardSalesAmd: roundMoney(sales.card),
      returnsCount: returns.count,
      returnsAmd: roundMoney(returns.total),
      cashReturnsAmd: roundMoney(returns.cash),
      cardReturnsAmd: roundMoney(returns.card),
      cashInAmd: roundMoney(ops.cashIn),
      cashOutAmd: roundMoney(ops.cashOut),
      advancesCount: taken.count,
      advancesCashAmd: roundMoney(taken.cash - given.cash),
      advancesCardAmd: roundMoney(taken.card - given.card),
      expectedCashAmd: roundMoney(opening + sales.cash - returns.cash + taken.cash - given.cash + ops.cashIn - ops.cashOut),
    };
  }

  saveHeldQueue(slot: number, cashierId: string, items: CartLine[]): HeldQueueRecord {
    if (slot < 1 || slot > 9) throw new Error("Queue slot must be 1–9");
    const id = `queue-${slot}`;
    const updatedAt = nowIso();
    this.sqlite
      .prepare(
        `INSERT INTO held_queues (id, label, cashier_id, items_json, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET label=excluded.label, cashier_id=excluded.cashier_id, items_json=excluded.items_json, created_at=excluded.created_at`
      )
      .run(id, String(slot), cashierId, JSON.stringify(items), updatedAt);
    return { slot, label: String(slot), items, updatedAt };
  }

  loadHeldQueue(slot: number): HeldQueueRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM held_queues WHERE id = ?").get(`queue-${slot}`) as
      | { id: string; label: string; items_json: string; created_at: string }
      | undefined;
    if (!row) return null;
    return { slot, label: row.label, items: JSON.parse(row.items_json) as CartLine[], updatedAt: row.created_at };
  }

  listHeldQueues(): HeldQueueRecord[] {
    const rows = this.sqlite.prepare("SELECT id, label, items_json, created_at FROM held_queues").all() as Array<{ id: string; label: string; items_json: string; created_at: string }>;
    const saved = new Map(rows.map((row) => [row.id, row]));
    return Array.from({ length: 9 }, (_, i) => {
      const row = saved.get(`queue-${i + 1}`);
      return { slot: i + 1, label: row?.label ?? String(i + 1), items: row ? (JSON.parse(row.items_json) as CartLine[]) : [], updatedAt: row?.created_at ?? "" };
    });
  }

  checkoutSale(input: {
    cashierId: string;
    /** `paidAmd`: сумма строки с уже напечатанного чека, её не пересчитываем. */
    items: Array<CartLine & { paidAmd?: number }>;
    cashAmd: number;
    cardAmd: number;
    useExtPOS: boolean;
    fiscal: { rseq: number; crn: string; fiscal: string };
    /** Чек пробит на самом аппарате, без программы. */
    fromDevice?: boolean;
    /** Ключ задания от кассы в браузере: одна продажа печатается один раз. */
    idempotencyKey?: string;
    /** Покупатель с картой. */
    customerId?: string | null;
    /** Выдали заказ: сколько закрыто его авансом. */
    orderId?: string | null;
    prepaidAmd?: number;
    /** Отпущено в долг этому покупателю. */
    creditAmd?: number;
    /** Чек уже напечатан: пишем его, даже если смену или товар успели закрыть. */
    pendingId?: string;
    createdAt?: string;
  }): ReceiptRecord {
    const shift = this.getOpenShift() ?? (input.pendingId ? this.lastShift() : null);
    if (!shift) throw new Error("No open shift");
    if (input.items.length === 0) throw new Error("Cart is empty");
    if (
      !Number.isInteger(input.fiscal.rseq) ||
      input.fiscal.rseq <= 0 ||
      !String(input.fiscal.crn ?? "").trim() ||
      !String(input.fiscal.fiscal ?? "").trim()
    ) {
      throw new Error("HDM_MISSING_FISCAL");
    }

    const receiptId = generateIdempotencyKey();
    const idempotencyKey = input.idempotencyKey ?? generateIdempotencyKey();
    const createdAt = input.createdAt ?? nowIso();
    const normalized = input.items.map((item, idx) => {
      // в журнал идёт то, что напечатано на чеке, даже если карточку товара за это время изменили или удалили
      const product = { id: item.productId, nameHy: item.nameHy, adgCode: item.adgCode, dep: item.dep, unit: item.unit };
      if (!product.adgCode) throw new Error("Missing ԱՏԳ ԱԱ");
      const total = item.paidAmd ?? lineTotalAmd(item.qty, item.unitPriceAmd, item.discountPct);
      const discountAmd = item.paidAmd === undefined ? lineDiscountAmd(item.qty, item.unitPriceAmd, item.discountPct) : Math.max(0, roundMoney(item.qty * item.unitPriceAmd - item.paidAmd));
      return { item, product, rpid: idx, discountAmd, total };
    });
    const totalAmd = sumMoney(normalized.map((row) => row.total));
    const prepaidAmd = roundMoney(input.prepaidAmd ?? 0);
    const creditAmd = roundMoney(input.creditAmd ?? 0);
    if (roundMoney(input.cashAmd + input.cardAmd + prepaidAmd + creditAmd) < totalAmd) {
      throw new Error("Payment is less than total");
    }

    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO receipts (id, idempotency_key, shift_id, type, original_receipt_id, total_amd, cash_amd, card_amd, use_ext_pos, hdm_crn, hdm_rseq, hdm_fiscal, created_at, prepaid_amd, order_id, credit_amd, customer_id)
           VALUES (?, ?, ?, 'sale', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          receiptId,
          idempotencyKey,
          shift.id,
          totalAmd,
          input.cashAmd,
          input.cardAmd,
          input.useExtPOS ? 1 : 0,
          input.fiscal.crn,
          input.fiscal.rseq,
          input.fiscal.fiscal,
          createdAt,
          prepaidAmd,
          input.orderId ?? null,
          creditAmd,
          input.customerId ?? null
        );

      const insertItem = this.sqlite.prepare(
        `INSERT INTO receipt_items (id, receipt_id, rpid, product_id, product_name, adg_code, dep, unit, qty, unit_price_amd, discount_amd, line_total_amd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const decStock = this.sqlite.prepare("UPDATE products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ?");
      const saveMark = this.sqlite.prepare("INSERT OR REPLACE INTO emarks (code, product_id, receipt_id, rpid, sold_at, returned_at) VALUES (?, ?, ?, ?, ?, NULL)");
      for (const row of normalized) {
        insertItem.run(
          generateIdempotencyKey(),
          receiptId,
          row.rpid,
          row.product.id,
          row.product.nameHy,
          row.product.adgCode,
          row.product.dep,
          row.product.unit,
          row.item.qty,
          row.item.unitPriceAmd,
          row.discountAmd,
          row.total
        );
        decStock.run(row.item.qty, createdAt, row.product.id);
        for (const code of row.item.marks ?? []) saveMark.run(code, row.product.id, receiptId, row.rpid, createdAt);
      }

      this.insertOutbox(idempotencyKey, "SALE_COMPLETED", {
        receiptId,
        shiftId: shift.id,
        cashierId: input.cashierId,
        totalAmd,
        cashAmd: input.cashAmd,
        cardAmd: input.cardAmd,
        useExtPOS: Boolean(input.useExtPOS),
        items: normalized.map((row) => ({
          rpid: row.rpid,
          productId: row.product.id,
          productName: row.product.nameHy,
          adgCode: row.product.adgCode,
          dep: row.product.dep,
          unit: row.product.unit,
          qty: row.item.qty,
          unitPriceAmd: row.item.unitPriceAmd,
          discountAmd: row.discountAmd,
          ...(row.item.discountBy ? { discountBy: row.item.discountBy } : {}),
          lineTotalAmd: row.total,
          ...(row.item.marks?.length ? { marks: row.item.marks } : {}),
        })),
        fiscal: input.fiscal,
        ...(input.customerId ? { customerId: input.customerId } : {}),
        ...(input.orderId ? { orderId: input.orderId, prepaidAmd } : {}),
        ...(creditAmd > 0 ? { creditAmd } : {}),
        ...(input.fromDevice ? { fromDevice: true } : {}),
        createdAt,
      });
      if (input.orderId) this.changeOrder(input.orderId, { status: "done", receiptId });
      this.changeDebt(input.customerId, creditAmd);
      this.rememberRseq(input.fiscal, input.fromDevice);
      if (input.pendingId) this.endFiscal(input.pendingId);
    });
    tx();
    return this.getReceipt(receiptId)!;
  }

  /** Чек, забранный с аппарата задним числом, последним не становится. */
  private rememberRseq(fiscal: { crn: string; rseq: number }, fromDevice = false): void {
    const [crn, rseq] = this.getMeta("lastRseq").split(":");
    if (!fromDevice || crn !== fiscal.crn || fiscal.rseq > Number(rseq)) this.setMeta("lastRseq", `${fiscal.crn}:${fiscal.rseq}`);
  }

  private lastShift(): ShiftRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM shifts ORDER BY opened_at DESC LIMIT 1").get() as Record<string, unknown> | undefined;
    return row ? this.mapShift(row) : null;
  }

  /** Последний чек, номер которого касса знает точно: от него ищем чек, про который ՀԴՄ не успел ответить. */
  lastFiscal(): { crn: string; rseq: number } | null {
    const [crn = "", rseq = ""] = this.getMeta("lastRseq").split(":");
    if (crn && Number(rseq) > 0) return { crn, rseq: Number(rseq) };
    const row = this.sqlite
      .prepare("SELECT hdm_crn AS crn, hdm_rseq AS rseq FROM receipts WHERE hdm_rseq > 0 AND hdm_crn <> '' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get() as { crn: string; rseq: number } | undefined;
    return row ?? null;
  }

  receiptByRseq(crn: string, rseq: number): ReceiptRecord | null {
    const row = this.sqlite.prepare("SELECT id FROM receipts WHERE hdm_crn = ? AND hdm_rseq = ? LIMIT 1").get(crn, rseq) as { id: string } | undefined;
    return row ? this.getReceipt(row.id) : null;
  }

  rseqTaken(crn: string, rseq: number): boolean {
    return Boolean(this.sqlite.prepare("SELECT 1 FROM receipts WHERE hdm_crn = ? AND hdm_rseq = ? LIMIT 1").get(crn, rseq));
  }

  beginFiscal(job: FiscalJob, totalAmd: number): PendingFiscal {
    const last = this.lastFiscal();
    const row: PendingFiscal = {
      ...job,
      id: generateIdempotencyKey(),
      status: "sending",
      totalAmd,
      crn: last?.crn ?? "",
      afterRseq: last?.rseq ?? 0,
      createdAt: nowIso(),
    };
    this.sqlite
      .prepare("INSERT INTO fiscal_pending (id, kind, status, total_amd, crn, after_rseq, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(row.id, row.kind, row.status, row.totalAmd, row.crn, row.afterRseq, JSON.stringify(row.payload), row.createdAt);
    return row;
  }

  markUnconfirmed(id: string): void {
    this.sqlite.prepare("UPDATE fiscal_pending SET status = 'unconfirmed' WHERE id = ?").run(id);
  }

  endFiscal(id: string): void {
    this.sqlite.prepare("DELETE FROM fiscal_pending WHERE id = ?").run(id);
  }

  /** Чеки, про которые касса не знает, вышли ли они. `all` добавляет те, что печатаются прямо сейчас. */
  listPendingFiscal(all = false): PendingFiscal[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM fiscal_pending ${all ? "" : "WHERE status = 'unconfirmed'"} ORDER BY created_at`)
      .all() as Array<{ id: string; kind: PendingFiscal["kind"]; status: PendingFiscal["status"]; total_amd: number; crn: string; after_rseq: number; payload_json: string; created_at: string }>;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      totalAmd: r.total_amd,
      crn: r.crn,
      afterRseq: r.after_rseq,
      payload: JSON.parse(r.payload_json),
      createdAt: r.created_at,
    }) as PendingFiscal);
  }

  /** Записывает ошибку в журнал и отправляет в кабинет. Повтор той же ошибки в течение 10 минут только увеличивает счётчик. */
  logProblem(input: { area: ProblemArea; message: string; userName?: string; amountAmd?: number }): void {
    const message = input.message.replace(/^Error:\s*/, "").slice(0, 600);
    const at = nowIso();
    const last = this.sqlite.prepare("SELECT id, area, message, last_at FROM problems ORDER BY last_at DESC, rowid DESC LIMIT 1").get() as
      | { id: string; area: string; message: string; last_at: string }
      | undefined;
    if (last && last.area === input.area && last.message === message && Date.parse(at) - Date.parse(last.last_at) < PROBLEM_REPEAT_MS) {
      this.sqlite.prepare("UPDATE problems SET times = times + 1, last_at = ? WHERE id = ?").run(at, last.id);
      return;
    }
    const id = generateIdempotencyKey();
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare("INSERT INTO problems (id, area, message, user_name, amount_amd, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, input.area, message, input.userName ?? "", input.amountAmd ?? null, at, at);
      this.sqlite.prepare("DELETE FROM problems WHERE id NOT IN (SELECT id FROM problems ORDER BY last_at DESC LIMIT ?)").run(PROBLEMS_KEPT);
      if (this.isBound()) {
        this.insertOutbox(id, "TILL_PROBLEM", { problemId: id, area: input.area, message, userName: input.userName ?? "", amountAmd: input.amountAmd ?? null, at });
      }
    })();
  }

  listProblems(limit = 200): TillProblem[] {
    const rows = this.sqlite.prepare("SELECT * FROM problems ORDER BY last_at DESC, rowid DESC LIMIT ?").all(limit) as Array<{
      id: string; area: string; message: string; user_name: string; amount_amd: number | null; times: number; created_at: string; last_at: string;
    }>;
    return rows.map((r) => ({ id: r.id, area: r.area, message: r.message, userName: r.user_name, amountAmd: r.amount_amd, times: r.times, createdAt: r.created_at, lastAt: r.last_at }));
  }

  receiptByIdempotencyKey(key: string): ReceiptRecord | null {
    const row = this.sqlite.prepare("SELECT id FROM receipts WHERE idempotency_key = ?").get(key) as { id: string } | undefined;
    return row ? this.getReceipt(row.id) : null;
  }

  previewReturn(originalReceiptId: string, items: ReturnInput["items"], preferredMethod: "proportional" | "cash" | "card" = "proportional") {
    const original = this.getReceipt(originalReceiptId);
    if (!original || original.type !== "sale") throw new Error("Original sale receipt not found");
    const already = this.returnedAmounts(originalReceiptId);
    let refundAmount = 0;
    const returnItems: Array<{ rpid: number; quantity: number; lineRefundAmd: number; productId: string; marks?: string[] }> = [];
    for (const req of items) {
      const line = original.items.find((i) => i.rpid === req.rpid);
      if (!line) throw new Error(`Unknown rpid ${req.rpid}`);
      const alreadyQty = already.qtyByRpid[req.rpid] ?? 0;
      if (req.quantity <= 0 || req.quantity - (line.qty - alreadyQty) > 1e-9) {
        throw new Error("Return quantity exceeds remaining");
      }
      // чек возвращают целиком: коды всех его единиц известны, перечислять их не нужно
      const marks = req.marks ?? (Math.abs(req.quantity - (line.qty - alreadyQty)) < 1e-9 ? line.marks : undefined);
      if (marks?.length && (marks.length > Math.ceil(req.quantity) || marks.some((code) => !line.marks?.includes(code)))) throw new Error("EMARK_RETURN");
      // последняя часть строки забирает остаток, иначе сотые терялись бы на округлении
      const rest = Math.abs(req.quantity - (line.qty - alreadyQty)) < 1e-9;
      const lineRefundAmd = rest
        ? roundMoney(line.lineTotalAmd - (already.amdByRpid[req.rpid] ?? 0))
        : roundMoney((line.lineTotalAmd * req.quantity) / line.qty);
      refundAmount = roundMoney(refundAmount + lineRefundAmd);
      returnItems.push({ rpid: req.rpid, quantity: req.quantity, lineRefundAmd, productId: line.productId, ...(marks?.length ? { marks } : {}) });
    }
    const whole = Object.keys(already.qtyByRpid).length === 0
      && original.items.every((line) => returnItems.some((item) => item.rpid === line.rpid && Math.abs(item.quantity - line.qty) < 1e-9));
    if (original.prepaidAmd > 0) {
      // часть денег пробита отдельным чеком аванса: возвращаем чек целиком, аванс снова числится за заказом
      if (!whole) throw new Error("RETURN_WHOLE_ONLY");
      return { original, refundAmount, creditBack: original.creditAmd, split: { cashAmountForReturn: original.cashAmd, cardAmountForReturn: original.cardAmd }, returnItems, whole };
    }
    // сначала уменьшается долг, и только остальное отдают деньгами
    const creditBack = Math.min(refundAmount, Math.max(0, roundMoney(original.creditAmd - already.creditAmd)));
    if (creditBack === refundAmount) return { original, refundAmount, creditBack, split: { cashAmountForReturn: 0, cardAmountForReturn: 0 }, returnItems, whole };
    const split = calculateRefundSplit(
      {
        cashPaid: original.cashAmd,
        cardPaid: original.cardAmd,
        alreadyRefundedCash: already.cashAmd,
        alreadyRefundedCard: already.cardAmd,
      },
      roundMoney(refundAmount - creditBack),
      preferredMethod
    );
    return { original, refundAmount, creditBack, split, returnItems, whole };
  }

  commitReturn(input: ReturnInput & { fiscal: { rseq: number; crn: string; fiscal: string }; useExtPOS: boolean; pendingId?: string; createdAt?: string; fromDevice?: boolean }): ReceiptRecord {
    if (
      !Number.isInteger(input.fiscal.rseq) ||
      input.fiscal.rseq <= 0 ||
      !String(input.fiscal.crn ?? "").trim() ||
      !String(input.fiscal.fiscal ?? "").trim()
    ) {
      throw new Error("HDM_MISSING_FISCAL");
    }
    const preview = this.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
    const shift = this.getOpenShift() ?? (input.pendingId ? this.lastShift() : null);
    if (!shift) throw new Error("No open shift");
    const receiptId = generateIdempotencyKey();
    const idempotencyKey = generateIdempotencyKey();
    const createdAt = input.createdAt ?? nowIso();

    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO receipts (id, idempotency_key, shift_id, type, original_receipt_id, total_amd, cash_amd, card_amd, use_ext_pos, hdm_crn, hdm_rseq, hdm_fiscal, created_at, prepaid_amd, order_id, credit_amd, customer_id)
           VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          receiptId,
          idempotencyKey,
          shift.id,
          preview.original.id,
          preview.refundAmount,
          preview.split.cashAmountForReturn,
          preview.split.cardAmountForReturn,
          input.useExtPOS ? 1 : 0,
          input.fiscal.crn,
          input.fiscal.rseq,
          input.fiscal.fiscal,
          createdAt,
          preview.original.prepaidAmd,
          preview.original.orderId,
          preview.creditBack,
          preview.original.customerId
        );

      const insertItem = this.sqlite.prepare(
        `INSERT INTO receipt_items (id, receipt_id, rpid, product_id, product_name, adg_code, dep, unit, qty, unit_price_amd, discount_amd, line_total_amd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const restore = this.sqlite.prepare("UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?");
      const freeMark = this.sqlite.prepare("UPDATE emarks SET returned_at = ? WHERE code = ? AND receipt_id = ?");
      for (const row of preview.returnItems) {
        const originalLine = preview.original.items.find((i) => i.rpid === row.rpid)!;
        insertItem.run(
          generateIdempotencyKey(),
          receiptId,
          row.rpid,
          originalLine.productId,
          originalLine.productName,
          originalLine.adgCode,
          originalLine.dep,
          originalLine.unit,
          row.quantity,
          originalLine.unitPriceAmd,
          roundMoney(originalLine.discountAmd * (row.quantity / originalLine.qty)),
          row.lineRefundAmd
        );
        restore.run(row.quantity, createdAt, originalLine.productId);
        for (const code of row.marks ?? []) freeMark.run(createdAt, code, preview.original.id);
      }

      this.insertOutbox(idempotencyKey, "RETURN_COMPLETED", {
        receiptId,
        originalReceiptId: preview.original.id,
        shiftId: shift.id,
        refundAmount: preview.refundAmount,
        split: preview.split,
        ...(preview.original.orderId ? { orderId: preview.original.orderId, prepaidAmd: preview.original.prepaidAmd } : {}),
        ...(preview.creditBack > 0 ? { creditAmd: preview.creditBack } : {}),
        items: preview.returnItems,
        fiscal: input.fiscal,
        createdAt,
      });
      // заказ снова не выдан, его аванс можно зачесть ещё раз или вернуть
      if (preview.original.orderId) this.changeOrder(preview.original.orderId, { status: "open", receiptId: null });
      this.changeDebt(preview.original.customerId, -preview.creditBack);
      this.rememberRseq(input.fiscal, input.fromDevice);
      if (input.pendingId) this.endFiscal(input.pendingId);
    });
    tx();
    return this.getReceipt(receiptId)!;
  }

  isAdvanceReturned(receiptId: string): boolean {
    return Boolean(this.sqlite.prepare("SELECT 1 FROM receipts WHERE original_receipt_id = ? AND type = 'advance_return'").get(receiptId));
  }

  orders(): TillOrders {
    const saved = this.getMeta("orders");
    return saved ? { ...NO_ORDERS, ...(JSON.parse(saved) as TillOrders) } : NO_ORDERS;
  }

  getOrder(id: string): ShopOrder | null {
    return this.orders().list.find((order) => order.id === id) ?? null;
  }

  private putOrder(order: ShopOrder): ShopOrder {
    const now = this.orders();
    this.setMeta("orders", JSON.stringify({ ...now, enabled: true, list: [...now.list.filter((row) => row.id !== order.id), order] }));
    return order;
  }

  private changeOrder(id: string, change: Partial<ShopOrder>): ShopOrder | null {
    const order = this.getOrder(id);
    return order ? this.putOrder({ ...order, ...change, updatedAt: nowIso() }) : null;
  }

  /** Заказы из кабинета. Свой, про который кабинет ещё не узнал, остаётся таким, как на кассе. */
  applyOrders(next: TillOrders): void {
    const mine = new Set(
      (this.sqlite.prepare("SELECT payload_json FROM outbox_events WHERE status <> 'synced' AND event_type IN ('ORDER_SAVED','ADVANCE_COMPLETED','ADVANCE_RETURNED','SALE_COMPLETED','RETURN_COMPLETED')").all() as Array<{ payload_json: string }>)
        .map((row) => JSON.parse(row.payload_json) as { orderId?: string; customerId?: string; order?: { id: string } })
        .flatMap((payload) => [payload.order?.id, payload.orderId, payload.customerId].filter((id): id is string => Boolean(id)))
    );
    const now = this.orders();
    const local = now.list.filter((order) => mine.has(order.id));
    const debts = { ...next.debts };
    for (const id of Object.keys({ ...debts, ...now.debts })) if (mine.has(id)) debts[id] = now.debts[id] ?? 0;
    const fresh = Date.now() - ORDER_KEPT_MS;
    const list = [...next.list.filter((order) => !mine.has(order.id)), ...local].filter((order) => order.status === "open" || Date.parse(order.updatedAt) > fresh);
    // версию не запоминаем, пока свои изменения не ушли: иначе ответ кабинета на них касса бы не увидела
    this.setMeta("orders", JSON.stringify({ enabled: next.enabled || local.length > 0, version: mine.size > 0 ? "" : next.version, list, debts }));
  }

  private changeDebt(customerId: string | null | undefined, byAmd: number): void {
    if (!customerId || byAmd === 0) return;
    const now = this.orders();
    this.setMeta("orders", JSON.stringify({ ...now, debts: { ...now.debts, [customerId]: roundMoney((now.debts[customerId] ?? 0) + byAmd) } }));
  }

  /** Заказ хранится на кассе и работает без интернета; в кабинет он уходит вместе с остальными событиями. */
  saveOrder(draft: OrderDraft, author: string): ShopOrder {
    const fields = cleanOrder(draft);
    const old = draft.id ? this.getOrder(draft.id) : null;
    if (draft.id && old?.status !== "open") throw new Error("ORDER_CLOSED");
    const at = nowIso();
    const order: ShopOrder = { id: old?.id ?? generateIdempotencyKey(), status: "open", receiptId: null, advances: old?.advances ?? [], author: old?.author ?? author, createdAt: old?.createdAt ?? at, ...fields, updatedAt: at };
    this.sqlite.transaction(() => {
      this.putOrder(order);
      this.sendOrder(order);
    })();
    return order;
  }

  /** Отменить можно заказ без аванса: деньги сначала возвращают чеком. */
  cancelOrder(id: string): ShopOrder {
    const order = this.getOrder(id);
    if (order?.status !== "open") throw new Error("ORDER_CLOSED");
    if (orderPaid(order) > 0) throw new Error("ORDER_HAS_ADVANCE");
    return this.sqlite.transaction(() => {
      const canceled = this.changeOrder(id, { status: "canceled" })!;
      this.sendOrder(canceled);
      return canceled;
    })();
  }

  private sendOrder({ advances: _advances, ...order }: ShopOrder): void {
    this.insertOutbox(generateIdempotencyKey(), "ORDER_SAVED", { order });
  }

  /** Чек «Կանխավճար» напечатан: деньги в кассе, за заказом записан аванс. */
  takeAdvance(input: PendingAdvance & AtDevice): ReceiptRecord {
    return this.insertAdvance("advance", input, null, (receipt) => {
      if (!input.orderId) return this.changeDebt(input.customerId, -receipt.totalAmd);
      const order = this.getOrder(input.orderId);
      if (order) this.changeOrder(order.id, { advances: [...order.advances, { receiptId: receipt.id, crn: receipt.hdmCrn!, rseq: receipt.hdmRseq!, cashAmd: receipt.cashAmd, cardAmd: receipt.cardAmd, at: receipt.createdAt }] });
    });
  }

  returnAdvance(input: PendingAdvanceReturn & AtDevice): ReceiptRecord {
    return this.insertAdvance("advance_return", input, input.receiptId, (receipt) => {
      if (!input.orderId) return this.changeDebt(input.customerId, receipt.totalAmd);
      const order = this.getOrder(input.orderId);
      if (order) this.changeOrder(order.id, { advances: order.advances.filter((a) => a.receiptId !== input.receiptId) });
    });
  }

  private insertAdvance(type: "advance" | "advance_return", input: (PendingAdvance | PendingAdvanceReturn) & AtDevice, originalId: string | null, then: (receipt: ReceiptRecord) => void): ReceiptRecord {
    if (!Number.isInteger(input.fiscal.rseq) || input.fiscal.rseq <= 0 || !String(input.fiscal.crn ?? "").trim() || !String(input.fiscal.fiscal ?? "").trim()) throw new Error("HDM_MISSING_FISCAL");
    const shift = this.getOpenShift() ?? (input.pendingId ? this.lastShift() : null);
    if (!shift) throw new Error("No open shift");
    const receiptId = generateIdempotencyKey();
    const idempotencyKey = generateIdempotencyKey();
    const createdAt = input.createdAt ?? nowIso();
    const totalAmd = roundMoney(input.cashAmd + input.cardAmd);
    this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO receipts (id, idempotency_key, shift_id, type, original_receipt_id, total_amd, cash_amd, card_amd, use_ext_pos, hdm_crn, hdm_rseq, hdm_fiscal, created_at, order_id, customer_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          receiptId, idempotencyKey, shift.id, type,
          // аванс мог взять другой компьютер: его чека здесь нет
          originalId && this.getReceipt(originalId) ? originalId : null,
          totalAmd, input.cashAmd, input.cardAmd, input.useExtPOS ? 1 : 0, input.fiscal.crn, input.fiscal.rseq, input.fiscal.fiscal, createdAt, input.orderId, input.customerId
        );
      then(this.getReceipt(receiptId)!);
      this.insertOutbox(idempotencyKey, type === "advance" ? "ADVANCE_COMPLETED" : "ADVANCE_RETURNED", {
        receiptId, ...(originalId ? { originalReceiptId: originalId } : {}), shiftId: shift.id, orderId: input.orderId, customerId: input.customerId,
        ...("cashierId" in input ? { cashierId: input.cashierId } : {}),
        totalAmd, cashAmd: input.cashAmd, cardAmd: input.cardAmd, useExtPOS: Boolean(input.useExtPOS), fiscal: input.fiscal, createdAt,
      });
      this.rememberRseq(input.fiscal);
      if (input.pendingId) this.endFiscal(input.pendingId);
    })();
    return this.getReceipt(receiptId)!;
  }

  listReceipts(limit = 100): ReceiptRecord[] {
    const rows = this.sqlite.prepare("SELECT id FROM receipts ORDER BY created_at DESC LIMIT ?").all(limit) as Array<{ id: string }>;
    return rows.map((r) => this.getReceipt(r.id)!);
  }

  getReceipt(id: string): ReceiptRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM receipts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const items = this.sqlite.prepare("SELECT * FROM receipt_items WHERE receipt_id = ? ORDER BY rpid").all(id) as Array<Record<string, unknown>>;
    const marks = this.marksOf(id);
    return {
      id: String(row.id),
      idempotencyKey: String(row.idempotency_key),
      shiftId: String(row.shift_id),
      type: row.type as ReceiptRecord["type"],
      originalReceiptId: (row.original_receipt_id as string | null) ?? null,
      totalAmd: Number(row.total_amd),
      cashAmd: Number(row.cash_amd),
      cardAmd: Number(row.card_amd),
      prepaidAmd: Number(row.prepaid_amd ?? 0),
      orderId: (row.order_id as string | null) ?? null,
      creditAmd: Number(row.credit_amd ?? 0),
      customerId: (row.customer_id as string | null) ?? null,
      useExtPos: Number(row.use_ext_pos) === 1,
      hdmCrn: (row.hdm_crn as string | null) ?? null,
      hdmRseq: row.hdm_rseq == null ? null : Number(row.hdm_rseq),
      hdmFiscal: (row.hdm_fiscal as string | null) ?? null,
      createdAt: String(row.created_at),
      items: items.map((item) => ({
        id: String(item.id),
        receiptId: String(item.receipt_id),
        rpid: Number(item.rpid),
        productId: String(item.product_id),
        productName: String(item.product_name),
        adgCode: String(item.adg_code),
        dep: Number(item.dep),
        unit: String(item.unit),
        qty: Number(item.qty),
        unitPriceAmd: Number(item.unit_price_amd),
        discountAmd: Number(item.discount_amd),
        lineTotalAmd: Number(item.line_total_amd),
        ...(marks.has(Number(item.rpid)) ? { marks: marks.get(Number(item.rpid)) } : {}),
      })),
    };
  }

  pendingOutboxCount(): number {
    const row = this.sqlite.prepare("SELECT COUNT(*) AS c FROM outbox_events WHERE status IN ('pending', 'failed', 'syncing')").get() as {
      c: number;
    };
    return row.c;
  }

  /** `hold`: события, которые облако пока не понимает; они ждут, не задерживая остальные. */
  listPendingOutbox(limit = 50, hold: OutboxEventType[] = []) {
    return this.sqlite
      .prepare(
        `SELECT * FROM outbox_events WHERE status IN ('pending', 'failed')
         ${hold.length ? `AND event_type NOT IN (${hold.map(() => "?").join(",")})` : ""}
         ORDER BY created_at ASC, rowid ASC LIMIT ?`
      )
      .all(...hold, limit) as Array<{
      id: string;
      idempotency_key: string;
      event_type: OutboxEventType;
      payload_json: string;
      status: string;
      attempts: number;
      last_error: string | null;
      created_at: string;
    }>;
  }

  markOutboxSyncing(ids: string[]): void {
    const stmt = this.sqlite.prepare("UPDATE outbox_events SET status = 'syncing' WHERE id = ?");
    const tx = this.sqlite.transaction(() => {
      for (const id of ids) stmt.run(id);
    });
    tx();
  }

  markOutboxSynced(idempotencyKeys: string[]): void {
    const stmt = this.sqlite.prepare(
      "UPDATE outbox_events SET status = 'synced', synced_at = ?, last_error = NULL WHERE idempotency_key = ?"
    );
    const ts = nowIso();
    const tx = this.sqlite.transaction(() => {
      for (const key of idempotencyKeys) stmt.run(ts, key);
    });
    tx();
  }

  markOutboxFailed(id: string, error: string): void {
    this.sqlite
      .prepare("UPDATE outbox_events SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?")
      .run(error, id);
  }

  /** Служебные отметки кассы (не настройки): что уже сверено с кабинетом. */
  getMeta(key: string): string {
    const row = this.sqlite.prepare("SELECT value FROM settings WHERE key = ?").get(`meta.${key}`) as { value: string } | undefined;
    return row?.value ?? "";
  }

  setMeta(key: string, value: string): void {
    this.sqlite
      .prepare("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(`meta.${key}`, value);
  }

  hasUnsentSnapshot(): boolean {
    return Boolean(
      this.sqlite.prepare("SELECT 1 FROM outbox_events WHERE event_type = 'STOCK_SNAPSHOT' AND status <> 'synced' LIMIT 1").get()
    );
  }

  /**
   * До этой версии приход на кассе не уходил в кабинет. Один раз отправляем накопленные остатки,
   * чтобы кабинет не затёр их своими.
   */
  private queueStockSnapshot(): void {
    if (this.getMeta("stockSnapshot")) return;
    const lines = this.listProducts().map((p) => ({ productId: p.id, sku: p.sku, qty: p.stockQty }));
    this.sqlite.transaction(() => {
      if (lines.length > 0 && this.isBound()) {
        this.insertOutbox(generateIdempotencyKey(), "STOCK_SNAPSHOT", { lines, createdAt: nowIso() });
      }
      this.setMeta("stockSnapshot", "1");
    })();
  }

  /** Изменения остатков из ещё не отправленных событий, по товарам, в порядке появления. */
  private unsentStockEffects(): Map<string, number[]> {
    const effects = new Map<string, number[]>();
    const push = (productId: unknown, change: number) => {
      const id = String(productId ?? "");
      effects.set(id, [...(effects.get(id) ?? []), change]);
    };
    const rows = this.sqlite
      .prepare(
        `SELECT event_type, payload_json FROM outbox_events
         WHERE status <> 'synced' AND event_type IN ('SALE_COMPLETED', 'RETURN_COMPLETED', 'STOCK_MOVED')
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as Array<{ event_type: OutboxEventType; payload_json: string }>;
    const soldProduct = this.sqlite.prepare("SELECT product_id FROM receipt_items WHERE receipt_id = ? AND rpid = ?");
    for (const row of rows) {
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (row.event_type === "SALE_COMPLETED") {
        for (const item of asRows(payload.items)) push(item.productId, -Number(item.qty));
      } else if (row.event_type === "RETURN_COMPLETED") {
        for (const item of asRows(payload.items)) {
          const sold = soldProduct.get(String(payload.originalReceiptId), Number(item.rpid)) as { product_id: string } | undefined;
          if (sold) push(sold.product_id, Number(item.quantity));
        }
      } else {
        for (const line of asRows(payload.lines)) push(line.productId, Number(line.qty));
      }
    }
    return effects;
  }

  resetStuckSyncing(): void {
    this.sqlite.prepare("UPDATE outbox_events SET status = 'pending' WHERE status = 'syncing'").run();
  }

  private classifierCache: ClassifierHit[] | null = null;

  private allClassifiers(): ClassifierHit[] {
    this.classifierCache ??= (
      this.sqlite.prepare("SELECT code, kind, name_hy, name_ru FROM classifiers ORDER BY kind, code").all() as Array<{ code: string; kind: "goods" | "service"; name_hy: string; name_ru: string }>
    ).map((r) => ({ code: r.code, kind: r.kind, nameHy: r.name_hy, nameRu: r.name_ru }));
    return this.classifierCache;
  }

  /** Поиск по коду, официальному и обычному названию («кола», «շամպուն»). */
  searchClassifiers(query: string, limit = 60): ClassifierHit[] {
    return query.trim() ? rankClassifiers(this.allClassifiers(), query, limit) : this.allClassifiers().slice(0, limit);
  }

  /** Коды, подходящие товару по названию: их предлагает карточка товара. */
  suggestClassifiers(nameHy: string, nameRu: string): ClassifierHit[] {
    return suggestClassifiers(this.allClassifiers(), nameHy, nameRu);
  }

  /** Подходящий код, если выбранный противоречит названию. */
  checkClassifier(code: string, nameHy: string, nameRu: string): ClassifierHit | null {
    return classifierDoubt(this.allClassifiers(), code, nameHy, nameRu);
  }

  /** Только коды официального списка: выдуманный код ՀԴՄ отклонит уже на чеке (183). */
  isValidClassifier(code: string): boolean {
    const all = this.allClassifiers();
    // список не поставился вместе с программой: проверяем хотя бы вид кода, чтобы склад не встал
    return all.length > 0 ? all.some((c) => c.code === code.trim()) : isValidClassifierCode(code);
  }

  private returnedAmounts(originalReceiptId: string): { cashAmd: number; cardAmd: number; creditAmd: number; qtyByRpid: Record<number, number>; amdByRpid: Record<number, number> } {
    const returns = this.sqlite
      .prepare("SELECT id, cash_amd, card_amd, credit_amd FROM receipts WHERE original_receipt_id = ? AND type = 'return'")
      .all(originalReceiptId) as Array<{ id: string; cash_amd: number; card_amd: number; credit_amd: number }>;
    const qtyByRpid: Record<number, number> = {};
    const amdByRpid: Record<number, number> = {};
    let cashAmd = 0;
    let cardAmd = 0;
    let creditAmd = 0;
    for (const ret of returns) {
      creditAmd += ret.credit_amd;
      cashAmd += ret.cash_amd;
      cardAmd += ret.card_amd;
      const items = this.sqlite.prepare("SELECT rpid, qty, line_total_amd FROM receipt_items WHERE receipt_id = ?").all(ret.id) as Array<{
        rpid: number;
        qty: number;
        line_total_amd: number;
      }>;
      for (const item of items) {
        qtyByRpid[item.rpid] = (qtyByRpid[item.rpid] ?? 0) + item.qty;
        amdByRpid[item.rpid] = roundMoney((amdByRpid[item.rpid] ?? 0) + item.line_total_amd);
      }
    }
    return { cashAmd: roundMoney(cashAmd), cardAmd: roundMoney(cardAmd), creditAmd: roundMoney(creditAmd), qtyByRpid, amdByRpid };
  }

  /** Правила скидок и карты из кабинета. Лежат на кассе, поэтому работают и без интернета. */
  discounts(): Discounts {
    const saved = this.getMeta("discounts");
    return saved ? { ...NO_DISCOUNTS, ...(JSON.parse(saved) as Discounts) } : NO_DISCOUNTS;
  }

  saveDiscounts(discounts: Discounts): void {
    this.setMeta("discounts", JSON.stringify(discounts));
  }

  /** Новая карта на кассе: процент назначил владелец. В кабинет она уходит вместе с остальными событиями. */
  issueCard(input: { name: string; phone: string; code: string }): CustomerCard {
    const discounts = this.discounts();
    if (discounts.newCardPct <= 0) throw new Error("Forbidden");
    const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    const card: CustomerCard = { id: generateIdempotencyKey(), name: clean(input.name, 120), phone: clean(input.phone, 30), code: clean(input.code, 60), pct: discounts.newCardPct };
    if (!card.name || (!phoneKey(card.phone) && !card.code)) throw new Error("CARD_EMPTY");
    const twin = discounts.customers.find((c) => phoneKey(card.phone) !== "" && phoneKey(c.phone) === phoneKey(card.phone)) ?? cardByCode(discounts.customers, card.code);
    if (twin) throw new Error(`CARD_TAKEN ${twin.name}`);
    this.sqlite.transaction(() => {
      this.saveDiscounts({ ...discounts, customers: [...discounts.customers, card] });
      this.insertOutbox(generateIdempotencyKey(), "CUSTOMER_SAVED", { id: card.id, name: card.name, phone: card.phone, code: card.code });
    })();
    return card;
  }

  /** Кто сейчас работает в программе: уходит в кабинет вместе с правкой товара и склада. */
  actor: { id: string; name: string } | null = null;

  /** То, что программа делает сама (например, забирает чеки из ՀԴՄ), на сотрудника не записывается. */
  asProgram<T>(change: () => T): T {
    const was = this.actor;
    this.actor = null;
    try {
      return change();
    } finally {
      this.actor = was;
    }
  }

  private insertOutbox(idempotencyKey: string, eventType: OutboxEventType, payload: Record<string, unknown>): void {
    const settings = this.getSettings();
    this.sqlite
      .prepare(
        `INSERT INTO outbox_events (id, idempotency_key, event_type, payload_json, status, attempts, created_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?)`
      )
      .run(
        generateIdempotencyKey(),
        idempotencyKey,
        eventType,
        JSON.stringify({
          storeId: settings.storeId,
          storePublicId: settings.storePublicId,
          branchId: settings.branchId,
          terminalId: settings.terminalId,
          terminalPublicId: settings.terminalPublicId,
          deviceId: settings.deviceId,
          ...(this.actor && JOURNALED.has(eventType) ? { by: this.actor } : {}),
          ...payload,
        }),
        nowIso()
      );
  }

  private isMarked(productId: string): boolean {
    return Boolean(this.sqlite.prepare("SELECT 1 FROM emarks WHERE product_id = ? LIMIT 1").get(productId));
  }

  /** Когда продали эту пачку. null: код ещё не продавали или товар вернули. */
  emarkSoldAt(code: string): string | null {
    const row = this.sqlite.prepare("SELECT sold_at FROM emarks WHERE code = ? AND returned_at IS NULL").get(code) as { sold_at: string } | undefined;
    return row?.sold_at ?? null;
  }

  /** Возврат без бумажного чека: находим продажу по коду с самой пачки. */
  saleByEmark(code: string): ReceiptRecord | null {
    const row = this.sqlite.prepare("SELECT receipt_id FROM emarks WHERE code = ? AND returned_at IS NULL").get(code) as { receipt_id: string } | undefined;
    return row ? this.getReceipt(row.receipt_id) : null;
  }

  private marksOf(receiptId: string): Map<number, string[]> {
    const marks = new Map<number, string[]>();
    for (const row of this.sqlite.prepare("SELECT rpid, code FROM emarks WHERE receipt_id = ? AND returned_at IS NULL ORDER BY rowid").all(receiptId) as Array<{ rpid: number; code: string }>) {
      marks.set(row.rpid, [...(marks.get(row.rpid) ?? []), row.code]);
    }
    return marks;
  }

  private barcodesOf(productId: string): string[] {
    return (this.sqlite.prepare("SELECT barcode FROM product_barcodes WHERE product_id = ? ORDER BY rowid").all(productId) as Array<{ barcode: string }>).map((b) => b.barcode);
  }

  private hydrateProduct(row: ProductRow, barcodes = this.barcodesOf(row.id), marked = this.isMarked(row.id)): ProductRecord {
    return {
      id: row.id,
      sku: row.sku,
      nameHy: row.name_hy,
      nameRu: row.name_ru,
      adgCode: row.adg_code,
      dep: row.dep,
      unit: row.unit,
      salePriceAmd: row.sale_price_amd,
      costPriceAmd: row.cost_price_amd,
      stockQty: row.stock_qty,
      weightPlu: row.weight_plu,
      tillCode: row.till_code,
      brand: row.brand,
      isActive: row.is_active === 1,
      isQuickTile: row.is_quick_tile === 1,
      minStockQty: row.min_stock_qty,
      barcodes,
      marked,
      updatedAt: row.updated_at,
    };
  }

  private mapShift(row: Record<string, unknown>): ShiftRecord {
    return {
      id: String(row.id),
      cashierId: String(row.cashier_id),
      openedAt: String(row.opened_at),
      closedAt: (row.closed_at as string | null) ?? null,
      openingCashAmd: Number(row.opening_cash_amd),
      closingCashAmd: row.closing_cash_amd == null ? null : Number(row.closing_cash_amd),
      zReportFiscal: (row.z_report_fiscal as string | null) ?? null,
      status: row.status as "open" | "closed",
    };
  }

  private migrateSchema(): void {
    const columns = this.sqlite.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === "pin_hash")) {
      this.sqlite.exec("ALTER TABLE users ADD COLUMN pin_hash TEXT");
    }
    const productColumns = this.sqlite.prepare("PRAGMA table_info(products)").all() as Array<{ name: string }>;
    if (!productColumns.some((c) => c.name === "is_quick_tile")) {
      this.sqlite.exec("ALTER TABLE products ADD COLUMN is_quick_tile INTEGER NOT NULL DEFAULT 0");
    }
    if (!productColumns.some((c) => c.name === "min_stock_qty")) {
      this.sqlite.exec("ALTER TABLE products ADD COLUMN min_stock_qty REAL NOT NULL DEFAULT 0");
      // минимумы, заданные в кабинете раньше, приедут при следующей сверке
      this.setMeta("catalogCursor", "");
    }
    if (!productColumns.some((c) => c.name === "till_code")) {
      this.sqlite.exec("ALTER TABLE products ADD COLUMN till_code TEXT");
      // коды товаров без штрихкода ставит кабинет, они приедут при следующей сверке
      this.setMeta("catalogCursor", "");
    }
    const receiptColumns = this.sqlite.prepare("PRAGMA table_info(receipts)").all() as Array<{ name: string }>;
    for (const [name, type] of [["prepaid_amd", "REAL NOT NULL DEFAULT 0"], ["order_id", "TEXT"], ["credit_amd", "REAL NOT NULL DEFAULT 0"], ["customer_id", "TEXT"]] as const) {
      if (!receiptColumns.some((c) => c.name === name)) this.sqlite.exec(`ALTER TABLE receipts ADD COLUMN ${name} ${type}`);
    }
    const catalogColumns = this.sqlite.prepare("PRAGMA table_info(master_catalog)").all() as Array<{ name: string }>;
    if (catalogColumns.length > 0 && !catalogColumns.some((c) => c.name === "industry")) {
      this.sqlite.exec("ALTER TABLE master_catalog ADD COLUMN industry TEXT NOT NULL DEFAULT 'grocery'");
    }
    if (!productColumns.some((c) => c.name === "brand")) {
      this.sqlite.exec("ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT ''");
      // фирмы, записанные в кабинете до обновления кассы, приедут при следующей сверке
      this.setMeta("catalogCursor", "");
    }
    if (catalogColumns.length > 0 && !catalogColumns.some((c) => c.name === "brand")) {
      this.sqlite.exec("ALTER TABLE master_catalog ADD COLUMN brand TEXT NOT NULL DEFAULT ''");
      this.setMeta("masterCatalogVersion", "");
    }
  }

  private mapUser(row: {
    id: string;
    name_hy: string;
    name_ru: string;
    role: Role;
    pin: string;
    pin_hash: string | null;
  }): UserRecord {
    return {
      id: row.id,
      nameHy: row.name_hy,
      nameRu: row.name_ru,
      role: isRole(row.role) ? row.role : "cashier",
      hasPin: Boolean(row.pin_hash || row.pin),
    };
  }

  private seedIfNeeded(): void {
    const settingsCount = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM settings").get() as { c: number }).c;
    if (settingsCount === 0) {
      this.saveSettings(DEFAULT_SETTINGS);
    }
    this.seedClassifiers();
    this.purgeUnboundDemoSeed();
    this.dropInventedDevices();
    for (let slot = 1; slot <= 9; slot++) {
      if (!this.loadHeldQueue(slot)) {
        this.saveHeldQueue(slot, "unassigned", []);
      }
    }
  }

  /**
   * Раньше касса сама вписывала порт весов и адрес принтера, которых в магазине нет, и после каждой продажи
   * искала этот принтер в сети. Один раз убираем придуманное; введённое человеком позже остаётся.
   */
  private dropInventedDevices(): void {
    if (this.getMeta("devicesCleaned")) return;
    const { scalesComPort, printerHost } = this.getSettings();
    if (scalesComPort === "COM3" || printerHost === "192.168.1.60") {
      this.saveSettings({ scalesComPort: scalesComPort === "COM3" ? "" : scalesComPort, printerHost: printerHost === "192.168.1.60" ? "" : printerHost });
    }
    this.setMeta("devicesCleaned", "1");
  }

  private purgeUnboundDemoSeed(): void {
    if (this.isBound()) return;
    const demo = this.sqlite
      .prepare("SELECT id FROM users WHERE id = 'cashier-1' AND name_hy = ?")
      .get("Անի Կարապետյան") as { id: string } | undefined;
    if (!demo) return;
    const receiptCount = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM receipts").get() as { c: number }).c;
    this.sqlite.prepare("DELETE FROM users WHERE id IN ('cashier-1', 'manager-1', 'owner-1')").run();
    if (receiptCount === 0) {
      this.sqlite.prepare("DELETE FROM product_barcodes").run();
      this.sqlite.prepare("DELETE FROM products").run();
      this.sqlite.prepare("DELETE FROM shifts").run();
      this.sqlite.prepare("DELETE FROM held_queues").run();
    }
  }

  private seedClassifiers(): void {
    const dir = this.options.classifiersDir;
    if (!dir) return;
    const goodsPath = path.join(dir, "atg_aa_2026_official.json");
    const servicesPath = path.join(dir, "adgt_services_official.json");
    // обновление программы может принести новую редакцию списка: сверяем файлы, а не только «есть ли строки»
    const edition = `2:${[goodsPath, servicesPath].map((file) => (fs.existsSync(file) ? fs.statSync(file).size : 0)).join(":")}`;
    if (edition === "2:0:0") return;
    const stored = this.sqlite.prepare("SELECT value FROM settings WHERE key = 'classifiersEdition'").get() as { value: string } | undefined;
    if (stored?.value === edition) return;
    const insert = this.sqlite.prepare("INSERT OR REPLACE INTO classifiers(code, kind, name_hy, name_ru) VALUES (?, ?, ?, ?)");
    const tx = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM classifiers").run();
      this.sqlite.prepare("INSERT INTO settings(key, value) VALUES ('classifiersEdition', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(edition);
      if (fs.existsSync(goodsPath)) {
        const json = JSON.parse(fs.readFileSync(goodsPath, "utf8")) as {
          items: Array<{ code: string; name_hy: string; name_ru: string }>;
        };
        for (const item of json.items ?? []) {
          insert.run(item.code, "goods", item.name_hy, item.name_ru);
        }
      }
      if (fs.existsSync(servicesPath)) {
        const json = JSON.parse(fs.readFileSync(servicesPath, "utf8")) as {
          items?: Array<{ code: string; name_hy?: string; name_ru?: string; kind?: string }>;
        };
        for (const item of json.items ?? []) {
          if (item.kind && item.kind !== "service") continue;
          insert.run(item.code, "service", item.name_hy ?? item.code, item.name_ru ?? item.name_hy ?? item.code);
        }
      }
    });
    tx();
  }

}

export function openDatabase(options: OpenDatabaseOptions): MarketProDb {
  return new MarketProDb(options);
}
