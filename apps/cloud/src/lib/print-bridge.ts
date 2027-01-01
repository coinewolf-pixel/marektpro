import { randomUUID } from "node:crypto";

/**
 * Мост «касса в браузере → компьютер магазина → ՀԴՄ».
 * Браузер не может открыть TCP-соединение с ՀԴՄ в локальной сети, поэтому чек печатает MarketPro POS (.exe),
 * который держит открытый запрос к облаку и забирает задания. Продажу записывает сам .exe и присылает её
 * обычной синхронизацией, поэтому облако никогда не создаёт чек без настоящих фискальных данных.
 *
 * Задания живут в памяти процесса: они нужны секунды, а облако MarketPro работает одним процессом.
 */

/** Компьютер не забрал задание за это время: печати точно не было, продажу можно повторить. */
export const CLAIM_TTL_MS = 20_000;
/** Задание забрано, но ответа нет: результат неизвестен, повторять вслепую нельзя. */
export const RESULT_TTL_MS = 180_000;
/** Касса считается на связи, пока держит запрос или обращалась недавно. */
const PRESENCE_TTL_MS = 12_000;
const KEEP_FINISHED_MS = 15 * 60_000;

/** tunnel: касса открывает соединение с налоговой, см. tax-tunnel.ts. */
export type BridgeJobKind = "sale" | "openShift" | "tunnel";
export type BridgeJobStatus = "pending" | "claimed" | "done" | "failed" | "expired" | "unknown";

export interface BridgeSaleLine {
  productId: string;
  qty: number;
  unitPriceAmd: number;
  discountPct: number;
  discountBy?: string;
  /** Коды маркировки E-Mark: касса передаст их на ՀԴՄ. */
  marks?: string[];
}

export interface BridgeSalePayload {
  lines: BridgeSaleLine[];
  paymentMethod: "cash" | "card" | "mixed";
  cashAmd: number;
  expectedTotalAmd: number;
  partnerTin: string | null;
  customerId?: string | null;
}

export interface BridgeJob {
  id: string;
  storeId: string;
  terminalId: string;
  kind: BridgeJobKind;
  userId: string;
  payload: BridgeSalePayload | { openingCashAmd: number } | { tunnelId: string };
  status: BridgeJobStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: number;
  claimedAt: number | null;
  finishedAt: number | null;
}

export interface TillPresence {
  storeId: string;
  branchId: string;
  terminalId: string;
  name: string;
  shiftOpen: boolean;
  hdmConfigured: boolean;
  version: string;
  /** Программа кассы умеет соединять сайт с налоговой. */
  tunnel?: boolean;
}

interface Waiter {
  deliver: (job: BridgeJob | null) => void;
}

interface BridgeState {
  jobs: Map<string, BridgeJob>;
  tills: Map<string, TillPresence & { seenAt: number; polling: number }>;
  waiters: Map<string, Waiter[]>;
}

const holder = globalThis as unknown as { __marketproBridge?: BridgeState };

function state(): BridgeState {
  holder.__marketproBridge ??= { jobs: new Map(), tills: new Map(), waiters: new Map() };
  return holder.__marketproBridge;
}

export function resetBridgeForTests(): void {
  holder.__marketproBridge = undefined;
}

function refresh(job: BridgeJob, now = Date.now()): BridgeJob {
  if (job.status === "pending" && now - job.createdAt > CLAIM_TTL_MS) {
    job.status = "expired";
    job.finishedAt = now;
  } else if (job.status === "claimed" && now - (job.claimedAt ?? now) > RESULT_TTL_MS) {
    job.status = "unknown";
    job.finishedAt = now;
  }
  return job;
}

function cleanup(now = Date.now()): void {
  for (const [id, job] of state().jobs) {
    refresh(job, now);
    if (job.finishedAt && now - job.finishedAt > KEEP_FINISHED_MS) state().jobs.delete(id);
  }
}

function claim(job: BridgeJob): BridgeJob {
  job.status = "claimed";
  job.claimedAt = Date.now();
  return job;
}

export function onlineTills(storeId: string, branchId?: string | null, now = Date.now()): TillPresence[] {
  return [...state().tills.values()]
    .filter((t) => t.storeId === storeId && (!branchId || branchId === "all" || t.branchId === branchId))
    .filter((t) => t.polling > 0 || now - t.seenAt < PRESENCE_TTL_MS)
    .map(({ seenAt: _s, polling: _p, ...till }) => till);
}

/** Касса ждёт задание. Возвращает его сразу, как только браузер отправит продажу, или null по таймауту. */
export async function waitForJob(presence: TillPresence, timeoutMs: number, signal?: AbortSignal): Promise<BridgeJob | null> {
  const s = state();
  cleanup();
  const previous = s.tills.get(presence.terminalId);
  const till = { ...presence, seenAt: Date.now(), polling: (previous?.polling ?? 0) + 1 };
  s.tills.set(presence.terminalId, till);
  const release = () => {
    const current = s.tills.get(presence.terminalId);
    if (current) {
      current.polling = Math.max(0, current.polling - 1);
      current.seenAt = Date.now();
    }
  };

  const ready = [...s.jobs.values()]
    .filter((j) => j.terminalId === presence.terminalId && j.storeId === presence.storeId && j.status === "pending")
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (ready) {
    release();
    return claim(ready);
  }

  return new Promise((resolve) => {
    const queue = s.waiters.get(presence.terminalId) ?? [];
    s.waiters.set(presence.terminalId, queue);
    let finished = false;
    const waiter: Waiter = {
      deliver: (job) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const at = queue.indexOf(waiter);
        if (at >= 0) queue.splice(at, 1);
        release();
        resolve(job);
      },
    };
    const onAbort = () => waiter.deliver(null);
    const timer = setTimeout(() => waiter.deliver(null), timeoutMs);
    if (signal?.aborted) return waiter.deliver(null);
    signal?.addEventListener("abort", onAbort);
    queue.push(waiter);
  });
}

export function enqueueJob(input: {
  id?: string;
  storeId: string;
  terminalId: string;
  kind: BridgeJobKind;
  userId: string;
  payload: BridgeJob["payload"];
}): BridgeJob {
  const s = state();
  cleanup();
  const id = input.id?.trim() || randomUUID();
  const existing = s.jobs.get(id);
  // повторное нажатие с тем же ключом не создаёт вторую печать
  if (existing && existing.storeId === input.storeId) return existing;
  const job: BridgeJob = {
    id,
    storeId: input.storeId,
    terminalId: input.terminalId,
    kind: input.kind,
    userId: input.userId,
    payload: input.payload,
    status: "pending",
    result: null,
    error: null,
    createdAt: Date.now(),
    claimedAt: null,
    finishedAt: null,
  };
  s.jobs.set(id, job);
  // самый свежий запрос кассы: старый мог остаться от оборванного соединения
  const waiter = s.waiters.get(input.terminalId)?.at(-1);
  if (waiter) waiter.deliver(claim(job));
  return job;
}

export function getJob(storeId: string, id: string): BridgeJob | null {
  const job = state().jobs.get(id);
  return job && job.storeId === storeId ? refresh(job) : null;
}

export function finishJob(
  storeId: string,
  terminalId: string,
  id: string,
  outcome: { ok: boolean; result?: Record<string, unknown>; error?: string }
): BridgeJob | null {
  const job = state().jobs.get(id);
  if (!job || job.storeId !== storeId || job.terminalId !== terminalId) return null;
  if (job.status === "done" || job.status === "failed") return job;
  job.status = outcome.ok ? "done" : "failed";
  job.result = outcome.result ?? null;
  job.error = outcome.ok ? null : (outcome.error ?? "error").slice(0, 600);
  job.finishedAt = Date.now();
  return job;
}
