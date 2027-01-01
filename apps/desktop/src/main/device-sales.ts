import { createHash } from "node:crypto";
import { emarkBarcode, parseEmark, roundMoney, sumMoney, verifyGtin } from "@marketpro/shared";
import type { DeviceReceipt, DeviceReceiptLine } from "@marketpro/hdm-protocol";
import { isHdmEndpointConfigured, type HdmClient } from "../devices/hdm-client.js";
import type { DeviceAnswer } from "./sync-worker.js";
import type { DeviceSaleNews, DeviceSaleRow, DeviceSalesPage, DeviceSalesResult, DeviceSalesStatus, ProductRecord } from "../shared/types.js";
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
/** Давно ничего не продавали: столько пустых проверок подряд, и спрашиваем реже. */
const LIVE_IDLE_AFTER = 24;
const LIVE_IDLE_MS = 15_000;
/** Аппарат выключен или работает сам по себе: стучимся всё реже. */
const LIVE_RETRY_MS = [30_000, 60_000, 300_000];
/** Часы аппарата могут немного отставать. */
const CLOCK_SLACK_MS = 10 * 60_000;
/**
 * С одним ՀԴՄ работают несколько касс: чек мог пробить сосед. Ждём, пока он отправит свой чек в облако,
 * и записываем только то, чего там нет. Каждая следующая касса ждёт дольше, чтобы двое не записали один чек.
 */
const SHARED_WAIT_MS = 45_000;
/** Между проверками аппарат свободен для соседа, а частые входы его подвешивают. */
const SHARED_MS = 60_000;
const SHARED_IDLE_MS = 180_000;
const SHARED_IDLE_AFTER = 10;
const TILLS = "deviceTills";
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

interface LiveRead {
  /** Когда открыли смену: чеки старше сами не записываются. */
  since: string;
  verdict: (rseq: number) => "take" | "skip" | "wait";
  /** Эти чеки в аппарате точно есть: с этого момента ждём, не отправит ли их сосед. */
  onFound: (rseqs: number[]) => void;
}

export class DeviceSales {
  /** Прочитанное хранит главный процесс: экран решает только «добавить», а не что именно. */
  private page: { receipts: DeviceReceipt[]; upTo: number; crn: string } | null = null;
  /** Живая связь: до какого номера дошли и какие чеки отложили, потому что они старше смены. */
  private pointer = { crn: "", rseq: 0 };
  old: { from: number; to: number } | null = null;

  constructor(private readonly db: MarketProDb) {}

  async read(hdm: HdmClient, from?: number, options?: LiveRead): Promise<DeviceSalesPage> {
    const live = options !== undefined;
    const { db } = this;
    this.page = null;
    const crn = deviceCrn(db);
    if (!crn || !hdm.readReceipts) throw new Error("DEVICE_SALES_NO_CRN");
    // чек без ответа тоже лежит в аппарате: сначала выясняем про него, иначе он запишется дважды
    if (db.listPendingFiscal().length > 0 && (await recheckPending(db, hdm)).left.length > 0) throw new Error("DEVICE_SALES_PENDING");
    const next = deviceSalesStart(db);
    if (this.old && next > this.old.to) this.old = null;
    const start = from !== undefined && Number.isInteger(from) && from > 0 ? from : live && this.pointer.crn === crn ? Math.max(next, this.pointer.rseq + 1) : next;
    const read = await hdm.readReceipts({ crn, from: start, limit: live ? LIVE_PAGE : PAGE, live, skip: (rseq) => db.rseqTaken(crn, rseq) || options?.verdict(rseq) === "skip" });
    const { receipts, more } = read;
    let { upTo } = read;
    let real = receipts.filter((receipt) => !isTest(receipt) && !(receipt.kind === "return" && receipts.some((r) => r.rseq === receipt.returnOf && isTest(r))));
    if (options) {
      options.onFound(real.map((receipt) => receipt.rseq));
      const waits = real.find((receipt) => options.verdict(receipt.rseq) === "wait");
      if (waits) {
        real = real.filter((receipt) => receipt.rseq < waits.rseq);
        upTo = waits.rseq - 1;
      }
      this.pointer = { crn, rseq: upTo };
      const before = Date.parse(options.since) - CLOCK_SLACK_MS;
      const older = real.filter((receipt) => receipt.createdAt && Date.parse(receipt.createdAt) < before);
      if (older.length > 0) this.old = { from: this.old?.from ?? older[0]!.rseq, to: older.at(-1)!.rseq };
      real = real.filter((receipt) => !older.includes(receipt));
    }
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

  /** Прочитанное не записали: в следующий раз читаем его снова. */
  rewind(): void {
    this.page = null;
    this.pointer = { crn: "", rseq: 0 };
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

  private done(read: number, crn: string): void {
    // отложенные чеки остаются непрочитанными для кнопки «Забрать чеки»
    const upTo = this.old ? Math.min(read, this.old.from - 1) : read;
    const [known, rseq] = this.db.getMeta(MARK).split(":");
    if (known !== crn || upTo > Number(rseq)) this.db.setMeta(MARK, `${crn}:${upTo}`);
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
    return this.db.asProgram(() => this.db.upsertProduct({
      sku: taken ? line.name : line.code,
      nameHy: line.name,
      nameRu: line.name,
      adgCode: line.adgCode,
      dep: line.dep,
      unit: line.unit || "հատ",
      salePriceAmd: line.priceAmd,
      barcodes: isBarcode ? [line.code] : [],
    }));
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
  private empty = 0;
  private failed = 0;
  private lastRseq = 0;
  private current: DeviceSalesStatus["state"] = "waiting";
  private checkedAt = 0;
  private answer: (DeviceAnswer & { at: number }) | null = null;
  /** Чек соседа или пробитый на аппарате? Номер и когда его увидели впервые. */
  private readonly waiting = new Map<number, number>();

  constructor(private readonly options: { db: MarketProDb; getHdm: () => HdmClient; onNews: (news: DeviceSaleNews) => void; now?: () => number }) {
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
        .catch(() => null)
        .then(() => {
          if (this.timer) this.plan(this.pause());
        });
    }, ms);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Пока облако не сказало, сколько касс в точке, считаем, что не одна. */
  shared(): boolean {
    const settings = this.options.db.getSettings();
    if (!settings.cloudUrl || !settings.apiToken || !settings.deviceId) return false;
    return Number(this.options.db.getMeta(TILLS) || 2) > 1;
  }

  /** Вопрос облаку вместе с обычной синхронизацией. */
  ask(): string {
    return this.waiting.size > 0 ? `${deviceCrn(this.options.db)}:${[...this.waiting.keys()].join(",")}` : "";
  }

  answered(answer: DeviceAnswer): void {
    this.answer = { ...answer, at: this.now() };
    if (this.options.db.getMeta(TILLS) !== String(answer.tills)) this.options.db.setMeta(TILLS, String(answer.tills));
  }

  private verdict(rseq: number): "take" | "skip" | "wait" {
    const { answer } = this;
    if (answer?.asked.includes(rseq) && answer.known.includes(rseq)) return "skip";
    if (!this.shared()) return "take";
    const seen = this.waiting.get(rseq);
    if (seen === undefined) return "wait";
    return answer?.asked.includes(rseq) && answer.at >= seen + SHARED_WAIT_MS * (1 + Math.max(0, answer.turn)) ? "take" : "wait";
  }

  pause(): number {
    if (this.failed > 0) return LIVE_RETRY_MS[Math.min(this.failed, LIVE_RETRY_MS.length) - 1]!;
    if (this.shared()) return this.empty >= SHARED_IDLE_AFTER ? SHARED_IDLE_MS : SHARED_MS;
    return this.empty >= LIVE_IDLE_AFTER ? LIVE_IDLE_MS : LIVE_MS;
  }

  status(): DeviceSalesStatus {
    return { state: this.blocked() ?? this.current, checkedAt: this.checkedAt, old: this.sales.old };
  }

  private blocked(): DeviceSalesStatus["state"] | null {
    const { db } = this.options;
    const settings = db.getSettings();
    if (!settings.deviceSalesLive) return "off";
    if (!isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort)) return "noDevice";
    if (!deviceCrn(db)) return "noReceipt";
    return db.getOpenShift() ? null : "noShift";
  }

  /** Чек печатается или ждёт ответа: он тоже есть в аппарате, и записать его должна сама печать. */
  private busy(): boolean {
    return this.options.db.listPendingFiscal(true).length > 0;
  }

  async check(): Promise<DeviceSaleNews | null> {
    const { db } = this.options;
    const shift = db.getOpenShift();
    if (this.blocked() || !shift || this.busy()) return null;
    const onFound = (rseqs: number[]) => {
      if (this.shared()) for (const rseq of rseqs) if (!this.waiting.has(rseq)) this.waiting.set(rseq, this.now());
    };
    const page = await this.sales.read(this.options.getHdm(), undefined, { since: shift.openedAt, verdict: (rseq) => this.verdict(rseq), onFound }).catch((err: unknown) => {
      this.failed += 1;
      // аппаратом могла в эту секунду пользоваться соседняя касса
      if (this.failed > 2 || !this.shared()) this.current = "noAnswer";
      throw err;
    });
    this.failed = 0;
    this.current = "ok";
    this.checkedAt = this.now();
    for (const rseq of this.waiting.keys()) if (rseq <= page.upTo) this.waiting.delete(rseq);
    // своя продажа тоже оживляет магазин: снова спрашиваем часто
    const { rseq = 0 } = db.lastFiscal() ?? {};
    this.empty = page.rows.length > 0 || this.waiting.size > 0 || rseq !== this.lastRseq ? 0 : this.empty + 1;
    this.lastRseq = rseq;
    if (page.rows.length === 0) return null;
    if (this.busy()) {
      this.sales.rewind();
      return null;
    }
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
