import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { calculateRefundSplit } from "@marketpro/hdm-protocol";
import { generateIdempotencyKey, type OutboxEventType, type Role } from "@marketpro/shared";
import { lineDiscountAmd, lineTotalAmd, roundAmd } from "../shared/money.js";
import type {
  CartLine,
  ClassifierHit,
  DesktopSettings,
  HeldQueueRecord,
  ProductRecord,
  ReceiptRecord,
  ReturnInput,
  ShiftRecord,
  UserRecord,
} from "../shared/types.js";

export interface OpenDatabaseOptions {
  dbPath: string;
  schemaPath?: string;
  classifiersDir?: string;
}

const DEFAULT_SETTINGS: DesktopSettings = {
  locale: "hy",
  cloudUrl: "",
  apiToken: "",
  storeId: "",
  storePublicId: "",
  branchId: "",
  terminalId: "",
  terminalPublicId: "",
  terminalToken: "",
  deviceId: "",
  hdmHost: "192.168.1.50",
  hdmPort: 1025,
  hdmPassword: "",
  hdmCashier: 3,
  hdmPin: "3233",
  hdmCrn: "31008940",
  useExtPOS: false,
  hdmSimulation: true,
  scalesComPort: "COM3",
  scalesBaudRate: 9600,
  scalesSimulation: true,
  printerHost: "192.168.1.60",
  printerPort: 9100,
  printerSimulation: true,
  lastSyncAt: null,
};

function nowIso(): string {
  return new Date().toISOString();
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

function ean13(twelve: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = twelve.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return twelve + String((10 - (sum % 10)) % 10);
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
  is_active: number;
  updated_at: string;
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
    this.seedIfNeeded();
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
        stmt.run(key, value === null || value === undefined ? "" : String(value));
      }
    });
    tx();
    return next;
  }

  listUsers(): UserRecord[] {
    const rows = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role FROM users WHERE is_active = 1 ORDER BY role, id")
      .all() as Array<{ id: string; name_hy: string; name_ru: string; role: Role }>;
    return rows.map((r) => ({ id: r.id, nameHy: r.name_hy, nameRu: r.name_ru, role: r.role }));
  }

  authenticate(userId: string, pin: string): UserRecord | null {
    const row = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role, pin FROM users WHERE id = ? AND is_active = 1")
      .get(userId) as { id: string; name_hy: string; name_ru: string; role: Role; pin: string } | undefined;
    if (!row || row.pin !== pin) return null;
    return { id: row.id, nameHy: row.name_hy, nameRu: row.name_ru, role: row.role };
  }

  getUser(userId: string): UserRecord | null {
    const row = this.sqlite
      .prepare("SELECT id, name_hy, name_ru, role FROM users WHERE id = ?")
      .get(userId) as { id: string; name_hy: string; name_ru: string; role: Role } | undefined;
    return row ? { id: row.id, nameHy: row.name_hy, nameRu: row.name_ru, role: row.role } : null;
  }

  listProducts(includeInactive = false): ProductRecord[] {
    const rows = this.sqlite
      .prepare(`SELECT * FROM products ${includeInactive ? "" : "WHERE is_active = 1"} ORDER BY name_hy`)
      .all() as ProductRow[];
    return rows.map((row) => this.hydrateProduct(row));
  }

  getProduct(id: string): ProductRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM products WHERE id = ?").get(id) as ProductRow | undefined;
    return row ? this.hydrateProduct(row) : null;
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

  searchProducts(query: string): ProductRecord[] {
    const q = `%${query.trim()}%`;
    const rows = this.sqlite
      .prepare(
        `SELECT DISTINCT p.* FROM products p
         LEFT JOIN product_barcodes b ON b.product_id = p.id
         WHERE p.is_active = 1 AND (
           p.sku LIKE ? OR p.name_hy LIKE ? OR p.name_ru LIKE ? OR p.adg_code LIKE ? OR b.barcode LIKE ? OR p.weight_plu LIKE ?
         )
         ORDER BY p.name_hy LIMIT 50`
      )
      .all(q, q, q, q, q, q) as ProductRow[];
    return rows.map((row) => this.hydrateProduct(row));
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
    weightPlu?: string | null;
    barcodes: string[];
  }): ProductRecord {
    const id = input.id ?? generateIdempotencyKey();
    const updatedAt = nowIso();
    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO products (id, sku, name_hy, name_ru, adg_code, dep, unit, sale_price_amd, cost_price_amd, stock_qty, weight_plu, is_active, updated_at)
           VALUES (@id, @sku, @name_hy, @name_ru, @adg_code, @dep, @unit, @sale_price_amd, @cost_price_amd, @stock_qty, @weight_plu, 1, @updated_at)
           ON CONFLICT(id) DO UPDATE SET
             sku=excluded.sku, name_hy=excluded.name_hy, name_ru=excluded.name_ru, adg_code=excluded.adg_code,
             dep=excluded.dep, unit=excluded.unit, sale_price_amd=excluded.sale_price_amd, cost_price_amd=excluded.cost_price_amd,
             stock_qty=excluded.stock_qty, weight_plu=excluded.weight_plu, is_active=1, updated_at=excluded.updated_at`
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
          weight_plu: input.weightPlu ?? null,
          updated_at: updatedAt,
        });
      this.sqlite.prepare("DELETE FROM product_barcodes WHERE product_id = ?").run(id);
      const insertBarcode = this.sqlite.prepare("INSERT INTO product_barcodes(barcode, product_id) VALUES (?, ?)");
      for (const barcode of input.barcodes.map((b) => b.trim()).filter(Boolean)) {
        insertBarcode.run(barcode, id);
      }
    });
    tx();
    return this.getProduct(id)!;
  }

  receiveStock(productId: string, qty: number): ProductRecord {
    this.sqlite.prepare("UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?").run(qty, nowIso(), productId);
    return this.getProduct(productId)!;
  }

  deleteProduct(productId: string): void {
    this.sqlite.prepare("UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?").run(nowIso(), productId);
  }

  applyCatalogPull(products: Array<Partial<ProductRecord> & { id: string }>): number {
    let updated = 0;
    const tx = this.sqlite.transaction(() => {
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
          stockQty: existing ? existing.stockQty : (remote.stockQty ?? 0),
          weightPlu: remote.weightPlu ?? existing?.weightPlu ?? null,
          barcodes: remote.barcodes ?? existing?.barcodes ?? [],
        });
        updated += 1;
      }
    });
    tx();
    return updated;
  }

  getOpenShift(): ShiftRecord | null {
    const row = this.sqlite.prepare("SELECT * FROM shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1").get() as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapShift(row) : null;
  }

  openShift(cashierId: string, openingCashAmd: number): ShiftRecord {
    const existing = this.getOpenShift();
    if (existing) return existing;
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

  shiftTotals(shiftId: string): { salesAmd: number; returnsAmd: number; cashSalesAmd: number; cardSalesAmd: number } {
    const sales = this.sqlite
      .prepare(`SELECT COALESCE(SUM(total_amd),0) AS total, COALESCE(SUM(cash_amd),0) AS cash, COALESCE(SUM(card_amd),0) AS card FROM receipts WHERE shift_id = ? AND type = 'sale'`)
      .get(shiftId) as { total: number; cash: number; card: number };
    const returns = this.sqlite
      .prepare(`SELECT COALESCE(SUM(total_amd),0) AS total FROM receipts WHERE shift_id = ? AND type = 'return'`)
      .get(shiftId) as { total: number };
    return { salesAmd: sales.total, returnsAmd: returns.total, cashSalesAmd: sales.cash, cardSalesAmd: sales.card };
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
    const result: HeldQueueRecord[] = [];
    for (let slot = 1; slot <= 9; slot++) {
      result.push(this.loadHeldQueue(slot) ?? { slot, label: String(slot), items: [], updatedAt: "" });
    }
    return result;
  }

  checkoutSale(input: {
    cashierId: string;
    items: CartLine[];
    cashAmd: number;
    cardAmd: number;
    useExtPOS: boolean;
    fiscal: { rseq: number; crn: string; fiscal: string };
  }): ReceiptRecord {
    const shift = this.getOpenShift();
    if (!shift) throw new Error("No open shift");
    if (input.items.length === 0) throw new Error("Cart is empty");

    const receiptId = generateIdempotencyKey();
    const idempotencyKey = generateIdempotencyKey();
    const createdAt = nowIso();
    const normalized = input.items.map((item, idx) => {
      const product = this.getProduct(item.productId);
      if (!product) throw new Error(`Unknown product ${item.productId}`);
      if (!product.adgCode) throw new Error("Missing ԱՏԳ ԱԱ");
      const discountAmd = lineDiscountAmd(item.qty, item.unitPriceAmd, item.discountPct);
      const total = lineTotalAmd(item.qty, item.unitPriceAmd, item.discountPct);
      return { item, product, rpid: idx, discountAmd, total };
    });
    const totalAmd = normalized.reduce((sum, row) => sum + row.total, 0);
    if (roundAmd(input.cashAmd + input.cardAmd) < totalAmd) {
      throw new Error("Payment is less than total");
    }

    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO receipts (id, idempotency_key, shift_id, type, original_receipt_id, total_amd, cash_amd, card_amd, use_ext_pos, hdm_crn, hdm_rseq, hdm_fiscal, created_at)
           VALUES (?, ?, ?, 'sale', NULL, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          createdAt
        );

      const insertItem = this.sqlite.prepare(
        `INSERT INTO receipt_items (id, receipt_id, rpid, product_id, product_name, adg_code, dep, unit, qty, unit_price_amd, discount_amd, line_total_amd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const decStock = this.sqlite.prepare("UPDATE products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ?");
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
      }

      this.insertOutbox(idempotencyKey, "SALE_COMPLETED", {
        receiptId,
        shiftId: shift.id,
        cashierId: input.cashierId,
        totalAmd,
        cashAmd: input.cashAmd,
        cardAmd: input.cardAmd,
        items: normalized.map((row) => ({
          productId: row.product.id,
          qty: row.item.qty,
          lineTotalAmd: row.total,
        })),
        fiscal: input.fiscal,
        createdAt,
      });
    });
    tx();
    return this.getReceipt(receiptId)!;
  }

  previewReturn(originalReceiptId: string, items: Array<{ rpid: number; quantity: number }>, preferredMethod: "proportional" | "cash" | "card" = "proportional") {
    const original = this.getReceipt(originalReceiptId);
    if (!original || original.type !== "sale") throw new Error("Original sale receipt not found");
    const already = this.returnedAmounts(originalReceiptId);
    let refundAmount = 0;
    const returnItems: Array<{ rpid: number; quantity: number; lineRefundAmd: number; productId: string }> = [];
    for (const req of items) {
      const line = original.items.find((i) => i.rpid === req.rpid);
      if (!line) throw new Error(`Unknown rpid ${req.rpid}`);
      const alreadyQty = already.qtyByRpid[req.rpid] ?? 0;
      if (req.quantity <= 0 || req.quantity - (line.qty - alreadyQty) > 1e-9) {
        throw new Error("Return quantity exceeds remaining");
      }
      const ratio = req.quantity / line.qty;
      const lineRefundAmd = roundAmd(line.lineTotalAmd * ratio);
      refundAmount += lineRefundAmd;
      returnItems.push({ rpid: req.rpid, quantity: req.quantity, lineRefundAmd, productId: line.productId });
    }
    const split = calculateRefundSplit(
      {
        cashPaid: original.cashAmd,
        cardPaid: original.cardAmd,
        alreadyRefundedCash: already.cashAmd,
        alreadyRefundedCard: already.cardAmd,
      },
      refundAmount,
      preferredMethod
    );
    return { original, refundAmount, split, returnItems };
  }

  commitReturn(input: ReturnInput & { fiscal: { rseq: number; crn: string; fiscal: string }; useExtPOS: boolean }): ReceiptRecord {
    const preview = this.previewReturn(input.originalReceiptId, input.items, input.preferredMethod ?? "proportional");
    const shift = this.getOpenShift();
    if (!shift) throw new Error("No open shift");
    const receiptId = generateIdempotencyKey();
    const idempotencyKey = generateIdempotencyKey();
    const createdAt = nowIso();

    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(
          `INSERT INTO receipts (id, idempotency_key, shift_id, type, original_receipt_id, total_amd, cash_amd, card_amd, use_ext_pos, hdm_crn, hdm_rseq, hdm_fiscal, created_at)
           VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          createdAt
        );

      const insertItem = this.sqlite.prepare(
        `INSERT INTO receipt_items (id, receipt_id, rpid, product_id, product_name, adg_code, dep, unit, qty, unit_price_amd, discount_amd, line_total_amd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const restore = this.sqlite.prepare("UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?");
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
          roundAmd(originalLine.discountAmd * (row.quantity / originalLine.qty)),
          row.lineRefundAmd
        );
        restore.run(row.quantity, createdAt, originalLine.productId);
      }

      this.insertOutbox(idempotencyKey, "RETURN_COMPLETED", {
        receiptId,
        originalReceiptId: preview.original.id,
        refundAmount: preview.refundAmount,
        split: preview.split,
        items: preview.returnItems,
        fiscal: input.fiscal,
        createdAt,
      });
    });
    tx();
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
    return {
      id: String(row.id),
      idempotencyKey: String(row.idempotency_key),
      shiftId: String(row.shift_id),
      type: row.type as "sale" | "return",
      originalReceiptId: (row.original_receipt_id as string | null) ?? null,
      totalAmd: Number(row.total_amd),
      cashAmd: Number(row.cash_amd),
      cardAmd: Number(row.card_amd),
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
      })),
    };
  }

  pendingOutboxCount(): number {
    const row = this.sqlite.prepare("SELECT COUNT(*) AS c FROM outbox_events WHERE status IN ('pending', 'failed', 'syncing')").get() as {
      c: number;
    };
    return row.c;
  }

  listPendingOutbox(limit = 50) {
    return this.sqlite
      .prepare(
        `SELECT * FROM outbox_events WHERE status IN ('pending', 'failed') ORDER BY created_at ASC LIMIT ?`
      )
      .all(limit) as Array<{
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

  resetStuckSyncing(): void {
    this.sqlite.prepare("UPDATE outbox_events SET status = 'pending' WHERE status = 'syncing'").run();
  }

  searchClassifiers(query: string, limit = 20): ClassifierHit[] {
    const q = `%${query.trim()}%`;
    return (
      this.sqlite
        .prepare(
          `SELECT code, kind, name_hy, name_ru FROM classifiers
           WHERE code LIKE ? OR name_hy LIKE ? OR name_ru LIKE ?
           ORDER BY code LIMIT ?`
        )
        .all(q, q, q, limit) as Array<{ code: string; kind: "goods" | "service"; name_hy: string; name_ru: string }>
    ).map((r) => ({ code: r.code, kind: r.kind, nameHy: r.name_hy, nameRu: r.name_ru }));
  }

  isValidClassifier(code: string): boolean {
    const row = this.sqlite.prepare("SELECT code FROM classifiers WHERE code = ?").get(code.trim());
    if (row) return true;
    return /^\d{4}$/.test(code.trim()) || /^\d{2}\.\d{2}$/.test(code.trim());
  }

  private returnedAmounts(originalReceiptId: string): { cashAmd: number; cardAmd: number; qtyByRpid: Record<number, number> } {
    const returns = this.sqlite
      .prepare("SELECT id, cash_amd, card_amd FROM receipts WHERE original_receipt_id = ? AND type = 'return'")
      .all(originalReceiptId) as Array<{ id: string; cash_amd: number; card_amd: number }>;
    const qtyByRpid: Record<number, number> = {};
    let cashAmd = 0;
    let cardAmd = 0;
    for (const ret of returns) {
      cashAmd += ret.cash_amd;
      cardAmd += ret.card_amd;
      const items = this.sqlite.prepare("SELECT rpid, qty FROM receipt_items WHERE receipt_id = ?").all(ret.id) as Array<{
        rpid: number;
        qty: number;
      }>;
      for (const item of items) {
        qtyByRpid[item.rpid] = (qtyByRpid[item.rpid] ?? 0) + item.qty;
      }
    }
    return { cashAmd, cardAmd, qtyByRpid };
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
          ...payload,
        }),
        nowIso()
      );
  }

  private hydrateProduct(row: ProductRow): ProductRecord {
    const barcodes = (
      this.sqlite.prepare("SELECT barcode FROM product_barcodes WHERE product_id = ?").all(row.id) as Array<{ barcode: string }>
    ).map((b) => b.barcode);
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
      isActive: row.is_active === 1,
      barcodes,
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

  private seedIfNeeded(): void {
    const productCount = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM products").get() as { c: number }).c;
    const userCount = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    if (userCount === 0) {
      const insert = this.sqlite.prepare("INSERT INTO users (id, name_hy, name_ru, role, pin, is_active) VALUES (?, ?, ?, ?, ?, 1)");
      insert.run("cashier-1", "Անի Կարապետյան", "Ани Карапетян", "cashier", "1111");
      insert.run("manager-1", "Նարեկ Սարգսյան", "Нарек Саргсян", "manager", "2222");
      insert.run("owner-1", "Արմեն Պետրոսյան", "Армен Петросян", "owner", "3333");
    }
    const settingsCount = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM settings").get() as { c: number }).c;
    if (settingsCount === 0) {
      this.saveSettings(DEFAULT_SETTINGS);
    }
    this.seedClassifiers();
    if (productCount === 0) {
      this.seedDemoProducts();
    }
    if (!this.getOpenShift()) {
      this.openShift("cashier-1", 20000);
    }
    for (let slot = 1; slot <= 9; slot++) {
      if (!this.loadHeldQueue(slot)) {
        this.saveHeldQueue(slot, "cashier-1", []);
      }
    }
  }

  private seedClassifiers(): void {
    const count = (this.sqlite.prepare("SELECT COUNT(*) AS c FROM classifiers").get() as { c: number }).c;
    if (count > 0) return;
    const dir = this.options.classifiersDir;
    if (!dir) return;
    const goodsPath = path.join(dir, "atg_aa_2026_official.json");
    const servicesPath = path.join(dir, "adgt_services_official.json");
    const insert = this.sqlite.prepare("INSERT OR IGNORE INTO classifiers(code, kind, name_hy, name_ru) VALUES (?, ?, ?, ?)");
    const tx = this.sqlite.transaction(() => {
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
          insert.run(item.code, "service", item.name_hy ?? item.code, item.name_ru ?? item.code);
        }
      }
    });
    tx();
  }

  private seedDemoProducts(): void {
    const demo: Array<{
      sku: string;
      nameHy: string;
      nameRu: string;
      adg: string;
      unit: string;
      price: number;
      cost: number;
      stock: number;
      plu?: string;
      barcodes: string[];
    }> = [
      { sku: "MILK-1L", nameHy: "Կաթ 1լ", nameRu: "Молоко 1л", adg: "0401", unit: "հատ", price: 520, cost: 380, stock: 48, barcodes: [ean13("485000100001")] },
      { sku: "COTTAGE", nameHy: "Կաթնաշոռ", nameRu: "Творог", adg: "0406", unit: "հատ", price: 890, cost: 610, stock: 24, barcodes: [ean13("485000100002"), ean13("485000100102")] },
      { sku: "BREAD", nameHy: "Հաց", nameRu: "Хлеб", adg: "1905", unit: "հատ", price: 250, cost: 140, stock: 60, barcodes: [ean13("485000100003")] },
      { sku: "SAUSAGE", nameHy: "Երշիկ", nameRu: "Колбаса", adg: "1601", unit: "հատ", price: 1450, cost: 980, stock: 18, barcodes: [ean13("485000100004")] },
      { sku: "BEEF", nameHy: "Տավարի միս", nameRu: "Говядина", adg: "0201", unit: "կգ", price: 4200, cost: 3100, stock: 22, plu: "00101", barcodes: [] },
      { sku: "POTATO", nameHy: "Կարտոֆիլ", nameRu: "Картофель", adg: "0701", unit: "կգ", price: 280, cost: 160, stock: 120, plu: "00145", barcodes: [] },
      { sku: "BANANA", nameHy: "Բանան", nameRu: "Бананы", adg: "0803", unit: "կգ", price: 780, cost: 520, stock: 40, plu: "00110", barcodes: [] },
      { sku: "WATER", nameHy: "Ջուր 0.5լ", nameRu: "Вода 0.5л", adg: "2201", unit: "հատ", price: 150, cost: 70, stock: 96, barcodes: [ean13("485000100008")] },
      { sku: "COLA", nameHy: "Կոլա 0.5լ", nameRu: "Кола 0.5л", adg: "2202", unit: "հատ", price: 320, cost: 180, stock: 72, barcodes: [ean13("485000100009")] },
      { sku: "COFFEE", nameHy: "Սուրճ 100գ", nameRu: "Кофе 100г", adg: "0901", unit: "հատ", price: 1650, cost: 1100, stock: 15, barcodes: [ean13("485000100010")] },
      { sku: "SUGAR", nameHy: "Շաքար 1կգ", nameRu: "Сахар 1кг", adg: "1701", unit: "հատ", price: 480, cost: 320, stock: 35, barcodes: [ean13("485000100011")] },
      { sku: "OIL", nameHy: "Ձեթ 1լ", nameRu: "Масло 1л", adg: "1512", unit: "հատ", price: 980, cost: 700, stock: 28, barcodes: [ean13("485000100012")] },
      { sku: "SOAP", nameHy: "Օճառ", nameRu: "Мыло", adg: "3401", unit: "հատ", price: 350, cost: 190, stock: 40, barcodes: [ean13("485000100013")] },
      { sku: "PASTE", nameHy: "Ատամի մածուկ", nameRu: "Зубная паста", adg: "3306", unit: "հատ", price: 720, cost: 430, stock: 20, barcodes: [ean13("485000100014")] },
      { sku: "TISSUE", nameHy: "Զուգարանի թուղթ", nameRu: "Туалетная бумага", adg: "4818", unit: "հատ", price: 640, cost: 390, stock: 30, barcodes: [ean13("485000100015")] },
    ];
    for (const item of demo) {
      this.upsertProduct({
        sku: item.sku,
        nameHy: item.nameHy,
        nameRu: item.nameRu,
        adgCode: item.adg,
        dep: 1,
        unit: item.unit,
        salePriceAmd: item.price,
        costPriceAmd: item.cost,
        stockQty: item.stock,
        weightPlu: item.plu ?? null,
        barcodes: item.barcodes,
      });
    }
  }
}

export function openDatabase(options: OpenDatabaseOptions): MarketProDb {
  return new MarketProDb(options);
}
