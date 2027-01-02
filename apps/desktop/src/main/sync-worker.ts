import { CLOUD_FEATURE_STOCK, closedAccess, type TillOrders, type Discounts, type OutboxEvent, type OutboxEventType, type TillAccess } from "@marketpro/shared";
import type { MarketProDb } from "./db.js";
import type { BootstrapStaff, DesktopSettings, ProductRecord, SyncStatus } from "../shared/types.js";

export interface SyncPushResponse {
  acceptedKeys: string[];
  duplicateKeys: string[];
}

export interface SyncPullResponse {
  products?: Array<Partial<ProductRecord> & { id: string }>;
  masterCatalog?: import("../shared/types.js").MasterCatalogHit[];
  staff?: BootstrapStaff[];
  serverTime?: string;
  features?: string[];
  access?: TillAccess | null;
  catalogVersion?: string;
  suppliers?: string[];
  store?: { id?: string; publicId?: string; industries?: string[]; allIndustries?: boolean };
  branch?: { id?: string; publicId?: string };
  terminal?: { id?: string; publicId?: string; bindToken?: string };
  device?: DeviceAnswer | null;
  /** Пусто, если с прошлой сверки скидки не менялись. */
  discounts?: Discounts | null;
  orders?: TillOrders | null;
}

/** Ответ облака про чеки, найденные в ՀԴՄ: сколько касс в точке, какая эта по очереди и что уже записано. */
export interface DeviceAnswer {
  tills: number;
  turn: number;
  asked: number[];
  known: number[];
}

export interface SyncWorkerOptions {
  db: MarketProDb;
  getSettings: () => DesktopSettings;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
  now?: () => number;
  /** Чеки из ՀԴՄ, которые мог пробить сосед: «номер аппарата:номера чеков». */
  deviceAsk?: () => string;
  onDevice?: (answer: DeviceAnswer) => void;
}

const PUSH_SIZE = 50;
/** После дня без интернета события уходят подряд, а не по 50 раз в 15 секунд. */
const PUSH_ROUNDS = 40;

const STOCK_EVENTS: OutboxEventType[] = ["STOCK_MOVED", "STOCK_SNAPSHOT"];

const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60_000;

export function computeBackoffMs(attempts: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts));
  return exp;
}

type OutboxRow = ReturnType<MarketProDb["listPendingOutbox"]>[number];

/** Сайт на связи, но событие не принял. */
class PushRefused extends Error {
  constructor(private readonly status: number) {
    super(`sync push HTTP ${status}`);
  }

  /** Дело в самом событии, а не в доступе магазина или перегрузке. */
  get aboutEvent(): boolean {
    return [400, 404, 409, 413, 422, 500].includes(this.status);
  }
}

export class SyncWorker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private online = false;
  private lastError: string | null = null;
  /** Облако умеет принимать складские события; старое их молча теряло бы, поэтому до обновления они ждут. */
  private cloudStock = false;
  /** Причина отказа словами сайта (магазин приостановлен, лимит касс): её нужно показать, а не прятать за «офлайн». */
  private notice: string | null = null;
  private nextAttemptAt = 0;
  private readonly fetchImpl: typeof fetch;
  private readonly intervalMs: number;
  private readonly now: () => number;

  constructor(private readonly options: SyncWorkerOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.intervalMs = options.intervalMs ?? 15_000;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (this.timer) return;
    this.options.db.resetStuckSyncing();
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getStatus(): SyncStatus {
    const settings = this.options.getSettings();
    return {
      online: this.online,
      pendingOutboxCount: this.options.db.pendingOutboxCount(),
      lastSyncAt: settings.lastSyncAt,
      lastError: this.lastError,
      notice: this.notice,
      syncing: this.running,
      access: this.options.db.getAccess(),
    };
  }

  async syncNow(): Promise<SyncStatus> {
    this.nextAttemptAt = 0;
    await this.tick(true);
    return this.getStatus();
  }

  async tick(force = false): Promise<void> {
    if (this.running) return;
    if (!force && this.now() < this.nextAttemptAt) return;
    this.running = true;
    try {
      const settings = this.options.getSettings();
      if (!settings.cloudUrl) {
        this.online = false;
        this.lastError = null;
        return;
      }
      const reachable = await this.probe(settings);
      this.online = reachable;
      if (!reachable) {
        this.lastError = "offline";
        this.scheduleBackoff(1);
        return;
      }
      if (this.options.db.getAccess()?.state === "closed") {
        // магазин не оплачен: продажи ждут в очереди на отправку, пока сайт снова не откроет доступ
        this.notice = null;
        this.lastError = "store_suspended";
        return;
      }
      const bound = await this.bindSeat(settings);
      await this.pushPending(bound);
      await this.pullCatalog(bound);
      this.options.db.saveSettings({ lastSyncAt: new Date(this.now()).toISOString() });
      this.lastError = null;
      this.nextAttemptAt = 0;
    } catch (err) {
      this.online = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.scheduleBackoff(2);
    } finally {
      this.running = false;
    }
  }

  private scheduleBackoff(attempts: number): void {
    this.nextAttemptAt = this.now() + computeBackoffMs(attempts);
  }

  private async bindSeat(settings: DesktopSettings): Promise<DesktopSettings> {
    if (!settings.cloudUrl || !settings.apiToken || !settings.deviceId || !settings.branchId) {
      return settings;
    }
    const res = await this.fetchImpl(`${trimSlash(settings.cloudUrl)}/api/sync/bind`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...authHeaders(settings),
      },
      body: JSON.stringify({
        deviceId: settings.deviceId,
        branchId: settings.branchId,
        terminalId: settings.terminalId || undefined,
        terminalToken: settings.terminalToken || undefined,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { messageHy?: string; messageRu?: string; error?: string };
      const locale = settings.locale === "ru" ? "ru" : "hy";
      this.notice = (locale === "ru" ? body.messageRu : body.messageHy) || null;
      throw new Error(this.notice || body.error || `sync bind HTTP ${res.status}`);
    }
    this.notice = null;
    const body = (await res.json()) as {
      store?: { id?: string; publicId?: string };
      terminal?: { id?: string; publicId?: string; bindToken?: string; branchId?: string };
    };
    return this.options.db.saveSettings({
      storeId: body.store?.id ?? settings.storeId,
      storePublicId: body.store?.publicId ?? settings.storePublicId,
      terminalId: body.terminal?.id ?? settings.terminalId,
      terminalPublicId: body.terminal?.publicId ?? settings.terminalPublicId,
      terminalToken: body.terminal?.bindToken ?? settings.terminalToken,
      branchId: body.terminal?.branchId ?? settings.branchId,
    });
  }

  private async probe(settings: DesktopSettings): Promise<boolean> {
    const url = `${trimSlash(settings.cloudUrl)}/api/sync/pull?probe=1`;
    try {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: authHeaders(settings),
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as SyncPullResponse | null;
        this.cloudStock = Boolean(body?.features?.includes(CLOUD_FEATURE_STOCK));
        if (body) this.options.db.setAccess(body.access ?? null);
      } else if (res.status === 403) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (body?.error === "store_suspended") this.options.db.setAccess(closedAccess(this.options.db.getAccess(), this.now()));
      }
      return res.ok || res.status === 403 || res.status === 404 || res.status === 405;
    } catch {
      try {
        const res = await this.fetchImpl(trimSlash(settings.cloudUrl), {
          method: "GET",
          signal: AbortSignal.timeout(4000),
        });
        return res.ok || res.status < 500;
      } catch {
        return false;
      }
    }
  }

  private async pushPending(settings: DesktopSettings): Promise<void> {
    for (let round = 0; round < PUSH_ROUNDS; round += 1) {
      const pending = this.options.db.listPendingOutbox(PUSH_SIZE, this.cloudStock ? [] : STOCK_EVENTS);
      if (pending.length === 0) return;
      const sent = await this.pushRows(settings, pending).catch(async (err: unknown) => {
        if (!(err instanceof PushRefused) || !err.aboutEvent) throw err;
        // одно событие, которое сайт не может принять, не должно держать остальные продажи и обновление товаров
        for (const row of pending) {
          await this.pushRows(settings, [row]).catch((reason: unknown) => {
            if (!(reason instanceof PushRefused) || !reason.aboutEvent) throw reason;
            // об отказе по самой записи журнала не пишем, иначе он плодил бы сам себя
            if (row.attempts === 0 && row.event_type !== "TILL_PROBLEM") this.options.db.logProblem({ area: "sync", message: `${reason.message} ${row.event_type}` });
          });
        }
        return 0;
      });
      if (sent < PUSH_SIZE) return;
    }
  }

  /** Сколько событий сайт принял. */
  private async pushRows(settings: DesktopSettings, ready: OutboxRow[]): Promise<number> {
    this.options.db.markOutboxSyncing(ready.map((r) => r.id));
    const events: OutboxEvent[] = ready.map((row) => {
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      return {
        id: row.id,
        idempotencyKey: row.idempotency_key,
        storeId: String(payload.storeId ?? settings.storeId),
        terminalId: String(payload.terminalId ?? settings.terminalId),
        eventType: row.event_type,
        payload,
        createdAt: row.created_at,
        status: "syncing",
        attempts: row.attempts,
        lastError: row.last_error,
      };
    });

    try {
      const res = await this.fetchImpl(`${trimSlash(settings.cloudUrl)}/api/sync/push`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...authHeaders(settings),
        },
        body: JSON.stringify({
          events,
          deviceId: settings.deviceId,
          branchId: settings.branchId,
          storePublicId: settings.storePublicId,
          terminalPublicId: settings.terminalPublicId,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        throw new PushRefused(res.status);
      }
      const body = (await res.json()) as SyncPushResponse;
      const accepted = new Set([...(body.acceptedKeys ?? []), ...(body.duplicateKeys ?? [])]);
      this.options.db.markOutboxSynced([...accepted]);
      for (const row of ready) {
        if (!accepted.has(row.idempotency_key)) {
          this.options.db.markOutboxFailed(row.id, "not accepted by cloud");
        }
      }
      return ready.filter((row) => accepted.has(row.idempotency_key)).length;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      for (const row of ready) {
        this.options.db.markOutboxFailed(row.id, message);
      }
      throw err;
    }
  }

  private async pullCatalog(settings: DesktopSettings): Promise<void> {
    const { db } = this.options;
    const stock = this.cloudStock && !db.hasUnsentSnapshot();
    const params = new URLSearchParams();
    // время берётся с сервера: часы на компьютере кассы могут спешить, и тогда изменения терялись бы
    const since = stock && !db.getMeta("stockSynced") ? "" : db.getMeta("catalogCursor");
    if (since) params.set("since", since);
    if (settings.deviceId) params.set("deviceId", settings.deviceId);
    if (settings.branchId) params.set("branchId", settings.branchId);
    params.set("catalogVersion", db.getMeta("masterCatalogVersion"));
    params.set("discounts", db.discounts().version);
    params.set("orders", db.orders().version);
    const ask = this.options.deviceAsk?.();
    if (ask) params.set("device", ask);
    const query = params.toString() ? `?${params.toString()}` : "";
    const res = await this.fetchImpl(`${trimSlash(settings.cloudUrl)}/api/sync/pull${query}`, {
      method: "GET",
      headers: authHeaders(settings),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return;
    if (!res.ok) {
      throw new Error(`sync pull HTTP ${res.status}`);
    }
    const body = (await res.json()) as SyncPullResponse;
    if (Array.isArray(body.products) && body.products.length > 0) {
      db.applyCatalogPull(body.products, { stock });
    }
    if (body.device) this.options.onDevice?.(body.device);
    if (body.discounts) db.saveDiscounts(body.discounts);
    if (body.orders) db.applyOrders(body.orders);
    if (Array.isArray(body.suppliers)) db.rememberSuppliers(body.suppliers);
    if (body.serverTime) db.setMeta("catalogCursor", body.serverTime);
    if (stock) db.setMeta("stockSynced", "1");
    if (Array.isArray(body.masterCatalog) && body.masterCatalog.length > 0) {
      this.options.db.replaceMasterCatalog(body.masterCatalog);
      db.setMeta("masterCatalogVersion", body.catalogVersion ?? "");
    }
    if (Array.isArray(body.staff) && body.staff.length > 0) {
      this.options.db.replaceStaff(body.staff);
    }
    if (body.store?.industries || body.store?.allIndustries !== undefined) {
      this.options.db.saveSettings({
        industries: body.store.industries?.length ? body.store.industries : this.options.getSettings().industries,
        allIndustries: Boolean(body.store.allIndustries),
      });
    }
  }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function authHeaders(settings: DesktopSettings): Record<string, string> {
  return settings.apiToken ? { authorization: `Bearer ${settings.apiToken}` } : {};
}
