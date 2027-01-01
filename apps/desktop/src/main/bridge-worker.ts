import type { HdmClient } from "../devices/hdm-client.js";
import { isHdmEndpointConfigured } from "../devices/hdm-client.js";
import { lineTotalAmd, cartTotalAmd } from "../shared/money.js";
import type { CartLine, DesktopSettings } from "../shared/types.js";
import { executeFiscalSale } from "./checkout.js";
import type { MarketProDb } from "./db.js";
import { runTaxTunnel } from "./tax-tunnel.js";

/**
 * Печать чеков для касс, открытых в браузере (телефон, планшет, другой компьютер без .exe).
 * Программа держит открытый запрос к облаку, забирает продажу, печатает её на ՀԴՄ обычным путём
 * (executeFiscalSale) и сообщает результат. Локальная касса от облака не зависит: если связи нет, мост просто ждёт.
 */

interface SaleJobPayload {
  lines: Array<{ productId: string; qty: number; unitPriceAmd: number; discountPct: number; discountBy?: string; marks?: string[] }>;
  paymentMethod: "cash" | "card" | "mixed";
  cashAmd: number;
  expectedTotalAmd: number;
  partnerTin: string | null;
  customerId?: string | null;
}

export interface BridgeJob {
  id: string;
  kind: "sale" | "openShift" | "tunnel";
  userId: string;
  payload: SaleJobPayload | { openingCashAmd: number } | { tunnelId: string };
}

export interface BridgeOutcome {
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
}

export interface BridgeWorkerOptions {
  db: MarketProDb;
  getHdm: () => HdmClient;
  version: string;
  afterSale?: () => void;
  fetchImpl?: typeof fetch;
}

const HOLD_TIMEOUT_MS = 40_000;
const UNBOUND_RETRY_MS = 5_000;
/** Сервер ещё без моста (404): не долбим его. */
const UNSUPPORTED_RETRY_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 30_000;
const RESULT_ATTEMPTS = 6;

export async function runBridgeJob(options: { db: MarketProDb; getHdm: () => HdmClient; job: BridgeJob }): Promise<BridgeOutcome> {
  const { db, job } = options;
  try {
    if (job.kind === "openShift") {
      if (!db.getOpenShift()) {
        const user = db.getUser(job.userId) ?? db.listUsers()[0];
        if (!user) return { ok: false, error: "NO_LOCAL_USER" };
        db.openShift(user.id, (job.payload as { openingCashAmd: number }).openingCashAmd);
      }
      return { ok: true, result: { shiftOpen: true } };
    }

    // это задание уже напечатано (ответ потерялся по дороге): второй чек не печатаем
    const printed = db.receiptByIdempotencyKey(job.id);
    if (printed) return { ok: true, result: saleResult(printed) };

    const payload = job.payload as SaleJobPayload;
    const items: CartLine[] = payload.lines.map((line) => {
      const product = db.getProduct(line.productId);
      if (!product) throw new Error("PRODUCT_NOT_SYNCED");
      return {
        productId: product.id,
        sku: product.sku,
        nameHy: product.nameHy,
        nameRu: product.nameRu,
        adgCode: product.adgCode,
        dep: product.dep,
        unit: product.unit,
        qty: line.qty,
        unitPriceAmd: line.unitPriceAmd,
        discountPct: line.discountPct,
        ...(line.discountBy ? { discountBy: line.discountBy } : {}),
        lineTotalAmd: lineTotalAmd(line.qty, line.unitPriceAmd, line.discountPct),
        ...(line.marks?.length ? { marks: line.marks } : {}),
      };
    });
    const total = cartTotalAmd(items);
    const cashAmd = payload.paymentMethod === "cash" ? total : payload.paymentMethod === "mixed" ? Math.min(payload.cashAmd, total) : 0;
    const cashierId = db.getUser(job.userId)?.id ?? db.getOpenShift()?.cashierId ?? job.userId;
    const sale = await executeFiscalSale({
      db,
      cashierId,
      hdm: options.getHdm(),
      idempotencyKey: job.id,
      input: {
        items,
        paymentMethod: payload.paymentMethod,
        cashAmd,
        cardAmd: total - cashAmd,
        tenderedAmd: cashAmd,
        partnerTin: payload.partnerTin,
        customerId: payload.customerId ?? null,
      },
    });
    return { ok: true, result: saleResult(sale.receipt) };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (!/^(SHIFT_CLOSED|MIXED_SPLIT)/.test(error)) {
      db.logProblem({ area: "web", message: error, userName: db.getUser(job.userId)?.nameHy, amountAmd: (job.payload as SaleJobPayload).expectedTotalAmd });
    }
    return { ok: false, error };
  }
}

function saleResult(receipt: {
  id: string;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  hdmCrn: string | null;
  hdmRseq: number | null;
  hdmFiscal: string | null;
}): Record<string, unknown> {
  return {
    receiptId: receipt.id,
    totalAmd: receipt.totalAmd,
    cashAmd: receipt.cashAmd,
    cardAmd: receipt.cardAmd,
    crn: receipt.hdmCrn,
    rseq: receipt.hdmRseq,
    fiscal: receipt.hdmFiscal,
  };
}

export class BridgeWorker {
  private running = false;
  private waiting: AbortController | null = null;
  private wake: (() => void) | null = null;
  private failures = 0;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: BridgeWorkerOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.poke();
  }

  /** Состояние кассы изменилось (смена, настройки): сразу сообщаем его облаку новым запросом. */
  poke(): void {
    this.waiting?.abort();
    this.wake?.();
  }

  private async loop(): Promise<void> {
    while (this.running) {
      const pause = await this.step();
      if (pause > 0 && this.running) await this.sleep(pause);
    }
  }

  /** Один запрос задания. Возвращает паузу до следующего запроса. */
  async step(): Promise<number> {
    const settings = this.options.db.getSettings();
    if (!settings.cloudUrl || !settings.apiToken || !settings.terminalId || !settings.deviceId) return UNBOUND_RETRY_MS;
    const waiting = new AbortController();
    this.waiting = waiting;
    const timer = setTimeout(() => waiting.abort(), HOLD_TIMEOUT_MS);
    let job: BridgeJob | null;
    try {
      const res = await this.post(settings, "next", {
        shiftOpen: Boolean(this.options.db.getOpenShift()),
        hdmConfigured: isHdmEndpointConfigured(settings.hdmHost, settings.hdmPort),
        version: this.options.version,
        tunnel: true,
      }, waiting.signal);
      if (res.status === 404 || res.status === 405) return UNSUPPORTED_RETRY_MS;
      if (!res.ok) return this.backoff();
      job = ((await res.json()) as { job?: BridgeJob | null }).job ?? null;
      this.failures = 0;
    } catch {
      // прервали сами (смена состояния): запрашиваем заново сразу; иначе это обрыв связи
      return waiting.signal.aborted ? 200 : this.backoff();
    } finally {
      clearTimeout(timer);
      this.waiting = null;
    }
    if (!job) return 0;
    if (job.kind === "tunnel") {
      // вход в налоговую идёт рядом: чеки из-за него не ждут
      void this.tunnel(settings, (job.payload as { tunnelId: string }).tunnelId);
      return 0;
    }
    const outcome = await runBridgeJob({ db: this.options.db, getHdm: this.options.getHdm, job });
    await this.report(settings, job.id, outcome);
    if (outcome.ok && job.kind === "sale") this.options.afterSale?.();
    return 0;
  }

  private tunnel(settings: DesktopSettings, tunnelId: string): Promise<void> {
    return runTaxTunnel(tunnelId, async (body) => {
      const res = await this.post(settings, "tunnel", body, AbortSignal.timeout(HOLD_TIMEOUT_MS));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { data?: string; closed?: boolean };
    });
  }

  private async report(settings: DesktopSettings, jobId: string, outcome: BridgeOutcome): Promise<void> {
    for (let attempt = 0; attempt < RESULT_ATTEMPTS; attempt++) {
      try {
        const res = await this.post(settings, "result", { jobId, ...outcome }, AbortSignal.timeout(10_000));
        if (res.ok) return;
      } catch {
        // чек уже записан локально и придёт в облако синхронизацией; браузеру пробуем ответить ещё раз
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }

  private post(settings: DesktopSettings, path: "next" | "result" | "tunnel", body: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
    return this.fetchImpl(`${settings.cloudUrl.replace(/\/+$/, "")}/api/bridge/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${settings.apiToken}` },
      body: JSON.stringify({ terminalId: settings.terminalId, deviceId: settings.deviceId, ...body }),
      signal,
    });
  }

  private backoff(): number {
    this.failures += 1;
    return Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** this.failures);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      const self = this;
      function done() {
        clearTimeout(timer);
        self.wake = null;
        resolve();
      }
      this.wake = done;
    });
  }
}
