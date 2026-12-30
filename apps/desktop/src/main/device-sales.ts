import { createHash } from "node:crypto";
import { emarkBarcode, parseEmark, roundMoney, sumMoney, verifyGtin } from "@marketpro/shared";
import type { DeviceReceipt, DeviceReceiptLine } from "@marketpro/hdm-protocol";
import { isHdmEndpointConfigured, type HdmClient } from "../devices/hdm-client.js";
import type { DeviceSaleNews, DeviceSaleRow, DeviceSalesPage, DeviceSalesResult, ProductRecord } from "../shared/types.js";
import type { MarketProDb } from "./db.js";
import { FISCAL_UNKNOWN, recheckPending } from "./fiscal.js";

/**
 * Продажи, пробитые прямо на ՀԴՄ, без программы (например, сканером, подключённым к аппарату).
 * Аппарат не сообщает о них сам, но помнит каждый чек и отдаёт его по номеру. Касса читает номера,
 * которых у неё нет, и записывает их как обычные продажи: склад, смена и кабинет сходятся с аппаратом.
 */
const PAGE = 200;
/** За одну фоновую проверку: продажа с кассы не должна ждать долгого чтения. */
const LIVE_PAGE = 5;
const LIVE_MS = 5_000;
/** Аппарат выключен или работает сам по себе: стучимся реже. */
const LIVE_RETRY_MS = 60_000;
const MARK = "deviceRead";
/** Проверочный чек программы: это не продажа магазина. */
const TEST_CODE = "TEST";

function deviceCrn(db: MarketProDb): string {
  return db.lastFiscal()?.crn || db.getSettings().hdmCrn.trim();
}

/** До какого номера чеки этого аппарата уже разобраны. */
function handledUpTo(db: MarketProDb, crn: string): number {
  const [known = "", rseq = ""] = db.getMeta(MARK).split(":");
  if (known === crn && Number(rseq) > 0) return Number(rseq);
  return db.lastFiscal()?.rseq ?? 0;
}

export function deviceSalesStart(db: MarketProDb): number {
  return handledUpTo(db, deviceCrn(db)) + 1;
}

const same = (a: string, b: string) => a.trim().toLowerCase().slice(0, 50) === b.trim().toLowerCase().slice(0, 50);

/**
 * Товар магазина для строки чека: по штрихкоду или по точному названию. Короткий код вроде «001» в аппарате свой,
 * с артикулом магазина он может совпасть случайно, поэтому один код ничего не доказывает.
 */
function findProduct(db: MarketProDb, products: ProductRecord[], line: DeviceReceiptLine): ProductRecord | null {
  const byBarcode = line.code ? db.findProductByBarcode(line.code) : null;
  return byBarcode ?? (line.name ? products.find((p) => same(p.nameHy, line.name) || same(p.nameRu, line.name)) : null) ?? null;
}

function canCreate(db: MarketProDb, line: DeviceReceiptLine): boolean {
  return line.name !== "" && line.qty > 0 && line.dep > 0 && db.isValidClassifier(line.adgCode);
}

const isTest = (receipt: DeviceReceipt) => receipt.lines.length === 1 && receipt.lines[0]!.code === TEST_CODE;

function describe(db: MarketProDb, products: ProductRecord[], receipt: DeviceReceipt): DeviceSaleRow {
  const lines = receipt.lines.map((line) => {
    const product = findProduct(db, products, line);
    return { name: product?.nameHy || line.name, qty: line.qty, unit: product?.unit || line.unit, totalAmd: line.totalAmd, known: product !== null };
  });
  const state = (): DeviceSaleRow["state"] => {
    if (receipt.kind === "prepayment" || receipt.kind === "unreadable") return receipt.kind;
    if (receipt.kind === "return") return db.receiptByRseq(receipt.crn, receipt.returnOf) ? "ready" : "returnUnknown";
    if (receipt.lines.length === 0) return "simple";
    return receipt.lines.every((line, i) => line.qty > 0 && (lines[i]!.known || canCreate(db, line))) ? "ready" : "noCode";
  };
  return { rseq: receipt.rseq, kind: receipt.kind, createdAt: receipt.createdAt, totalAmd: receipt.totalAmd, lines, state: state() };
}

export class DeviceSales {
  /** Прочитанное хранит главный процесс: экран решает только «добавить», а не что именно. */
  private page: { receipts: DeviceReceipt[]; upTo: number; crn: string } | null = null;

  constructor(private readonly db: MarketProDb) {}

  async read(hdm: HdmClient, from?: number, live = false): Promise<DeviceSalesPage> {
    const { db } = this;
    this.page = null;
    const crn = deviceCrn(db);
    if (!crn || !hdm.readReceipts) throw new Error("DEVICE_SALES_NO_CRN");
    // чек без ответа тоже лежит в аппарате: сначала выясняем про него, иначе он запишется дважды
    if (db.listPendingFiscal().length > 0 && (await recheckPending(db, hdm)).left.length > 0) throw new Error("DEVICE_SALES_PENDING");
    const start = from !== undefined && Number.isInteger(from) && from > 0 ? from : deviceSalesStart(db);
    const { receipts, upTo, more } = await hdm.readReceipts({ crn, from: start, limit: live ? LIVE_PAGE : PAGE, live, skip: (rseq) => db.rseqTaken(crn, rseq) });
    const real = receipts.filter((receipt) => !isTest(receipt) && !(receipt.kind === "return" && receipts.some((r) => r.rseq === receipt.returnOf && isTest(r))));
    this.page = { receipts: real, upTo, crn };
    if (real.length === 0) this.done(upTo, crn);
    const products = db.listProducts();
    // возврат чека, который сам ещё только добавляется, тоже можно записать: чеки идут по порядку
    const sales = new Set(real.filter((r) => r.kind === "sale").map((r) => r.rseq));
    const rows = real.map((receipt) => {
      const row = describe(db, products, receipt);
      return row.state === "returnUnknown" && sales.has(receipt.returnOf) ? { ...row, state: "ready" as const } : row;
    });
    return { from: start, upTo, more, rows };
  }

  add(cashierId: string): DeviceSalesResult {
    const { db, page } = this;
    if (!page) throw new Error("DEVICE_SALES_READ_FIRST");
    if (!db.getOpenShift()) throw new Error("No open shift");
    this.page = null;
    const result: DeviceSalesResult = { added: 0, products: 0, left: [] };
    for (const receipt of page.receipts) {
      if (db.rseqTaken(receipt.crn, receipt.rseq)) continue;
      const before = result.products;
      try {
        result.products += receipt.kind === "return" ? this.addReturn(receipt) : this.addSale(receipt, cashierId);
        result.added += 1;
      } catch (err) {
        result.products = before;
        result.left.push(receipt.rseq);
        db.logProblem({ area: receipt.kind === "return" ? "return" : "sale", message: `DEVICE_RECEIPT #${receipt.rseq} ${err instanceof Error ? err.message : String(err)}`, amountAmd: receipt.totalAmd });
      }
    }
    this.done(page.upTo, page.crn);
    return result;
  }

  private done(upTo: number, crn: string): void {
    if (upTo > handledUpTo(this.db, crn) || !this.db.getMeta(MARK).startsWith(`${crn}:`)) this.db.setMeta(MARK, `${crn}:${Math.max(upTo, handledUpTo(this.db, crn))}`);
  }

  private fiscal(receipt: DeviceReceipt) {
    return { rseq: receipt.rseq, crn: receipt.crn, fiscal: FISCAL_UNKNOWN };
  }

  private addSale(receipt: DeviceReceipt, cashierId: string): number {
    const { db } = this;
    if (receipt.kind !== "sale") throw new Error("PREPAYMENT");
    if (receipt.lines.length === 0) throw new Error("NO_GOODS");
    const products = db.listProducts();
    const known = receipt.lines.map((line) => findProduct(db, products, line));
    if (receipt.lines.some((line, i) => !(line.qty > 0) || (!known[i] && !canCreate(db, line)))) throw new Error("NO_ATG");
    let created = 0;
    const items = receipt.lines.map((line, i) => {
      // тот же новый товар может стоять в чеке дважды
      let product = known[i] ?? (created > 0 ? findProduct(db, db.listProducts(), line) : null);
      if (!product) {
        product = this.createProduct(line);
        created += 1;
      }
      return {
        productId: product.id,
        sku: product.sku,
        nameHy: product.nameHy,
        nameRu: product.nameRu,
        adgCode: line.adgCode || product.adgCode,
        dep: line.dep || product.dep,
        unit: product.unit,
        qty: line.qty,
        unitPriceAmd: line.priceAmd,
        discountPct: 0,
        lineTotalAmd: line.totalAmd,
        paidAmd: roundMoney(line.totalAmd),
        marks: receipt.marks.filter((mark) => product!.barcodes.includes(emarkBarcode(parseEmark(mark)?.gtin ?? ""))),
      };
    });
    const total = sumMoney(items.map((item) => item.paidAmd));
    const cardAmd = Math.min(total, roundMoney(receipt.cardAmd));
    db.checkoutSale({
      cashierId,
      items,
      cashAmd: roundMoney(total - cardAmd),
      cardAmd,
      useExtPOS: false,
      fiscal: this.fiscal(receipt),
      fromDevice: true,
      createdAt: receipt.createdAt || undefined,
      idempotencyKey: receiptKey(receipt),
    });
    return created;
  }

  private createProduct(line: DeviceReceiptLine): ProductRecord {
    const isBarcode = verifyGtin(line.code);
    const taken = !line.code || this.db.listProducts(true).some((product) => product.sku === line.code);
    return this.db.upsertProduct({
      sku: taken ? line.name : line.code,
      nameHy: line.name,
      nameRu: line.name,
      adgCode: line.adgCode,
      dep: line.dep,
      unit: line.unit || "հատ",
      salePriceAmd: line.priceAmd,
      barcodes: isBarcode ? [line.code] : [],
    });
  }

  private addReturn(receipt: DeviceReceipt): number {
    const { db } = this;
    const original = db.receiptByRseq(receipt.crn, receipt.returnOf);
    if (!original) throw new Error(`RETURN_OF #${receipt.returnOf}`);
    const items = receipt.lines.length
      ? receipt.lines.map((line) => {
          const row = original.items.find((item) => item.rpid === line.rpid && same(item.productName, line.name)) ?? original.items.find((item) => same(item.productName, line.name)) ?? original.items.find((item) => item.rpid === line.rpid);
          if (!row) throw new Error(`RETURN_LINE ${line.name}`);
          return { rpid: row.rpid, quantity: line.qty };
        })
      : original.items.map((item) => ({ rpid: item.rpid, quantity: item.qty }));
    db.commitReturn({
      originalReceiptId: original.id,
      items,
      preferredMethod: receipt.cardAmd <= 0 ? "cash" : receipt.cardAmd >= receipt.totalAmd ? "card" : "proportional",
      fiscal: this.fiscal(receipt),
      useExtPOS: false,
      fromDevice: true,
      createdAt: receipt.createdAt || undefined,
    });
    return 0;
  }
}

/**
 * Живая связь: чек, пробитый на самом аппарате, появляется в кассе через несколько секунд, без кнопки.
 * Работает, если аппарат в режиме «Интеграция» разрешает продавать и на нём; если нет, чеки придут,
 * как только этот режим включат. Своей печати не мешает: пока касса печатает, ничего не спрашивает.
 */
export class DeviceSalesLive {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly sales: DeviceSales;

  constructor(private readonly options: { db: MarketProDb; getHdm: () => HdmClient; onNews: (news: DeviceSaleNews) => void }) {
    this.sales = new DeviceSales(options.db);
  }

  start(): void {
    this.plan(LIVE_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private plan(ms: number): void {
    this.timer = setTimeout(() => {
      void this.check()
        .then(() => LIVE_MS, () => LIVE_RETRY_MS)
        .then((next) => {
          if (this.timer) this.plan(next);
        });
    }, ms);
  }

  /** Чек печатается или ждёт ответа: он тоже есть в аппарате, и записать его должна сама печать. */
  private busy(): boolean {
    return this.options.db.listPendingFiscal(true).length > 0;
  }

  async check(): Promise<DeviceSaleNews | null> {
    const { db } = this.options;
    const settings = db.getSettings();
    const shift = db.getOpenShift();
    if (!settings.deviceSalesAuto || !isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort) || !shift || !deviceCrn(db) || this.busy()) return null;
    const page = await this.sales.read(this.options.getHdm(), undefined, true);
    if (page.rows.length === 0 || this.busy()) return null;
    const { left } = this.sales.add(shift.cashierId);
    const news = { added: page.rows.filter((row) => !left.includes(row.rseq)).map(({ rseq, totalAmd }) => ({ rseq, totalAmd })), left };
    this.options.onNews(news);
    return news;
  }
}

/** Один ключ у одного чека аппарата: компьютер и телефон, забравшие его оба, запишут в кабинет одну продажу. */
function receiptKey(receipt: DeviceReceipt): string {
  const hex = createHash("sha256").update(`${receipt.crn}:${receipt.rseq}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
