import { randomUUID } from "node:crypto";
import { Duplex } from "node:stream";
import { enqueueJob, onlineTills } from "./print-bridge";
import { shared } from "./shared-state";
import { isGuest } from "./staff-access";

/**
 * Служба входа налоговой отвечает только адресам Армении, а сайт MarketPro стоит за границей.
 * Поэтому соединение с ней открывает касса магазина, а сайт говорит с налоговой сквозь неё.
 * Шифрование (TLS) идёт от сайта до самой налоговой: касса передаёт байты, пароль в них она прочитать не может.
 * Адрес налоговой записан в программе кассы, отсюда его не изменить.
 */

const LIFE_MS = 45_000;
const MAX_BYTES = 1024 * 1024;

export class TunnelError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

class Tunnel extends Duplex {
  readonly id = randomUUID();
  private readonly toTax: Buffer[] = [];
  private finished = false;
  private wake: (() => void) | null = null;
  private received = 0;
  private readonly life: ReturnType<typeof setTimeout>;

  constructor(readonly storeId: string, readonly terminalId: string) {
    super();
    this.life = setTimeout(() => this.destroy(new TunnelError("TIMEOUT")), LIFE_MS);
  }

  override _read(): void {}

  override _write(chunk: Buffer, _encoding: string, done: () => void): void {
    this.toTax.push(chunk);
    this.wake?.();
    done();
  }

  override _final(done: () => void): void {
    this.finished = true;
    this.wake?.();
    done();
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    clearTimeout(this.life);
    this.finished = true;
    tunnels.delete(this.id);
    this.wake?.();
    done(error);
  }

  /** Касса ждёт байты для налоговой. */
  async pull(holdMs: number, signal?: AbortSignal): Promise<{ data: string; closed: boolean }> {
    if (this.toTax.length === 0 && !this.finished) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, holdMs);
        signal?.addEventListener("abort", () => resolve(), { once: true });
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
    return { data: Buffer.concat(this.toTax.splice(0)).toString("base64"), closed: this.finished };
  }

  /** Касса принесла ответ налоговой. */
  give(data: Buffer, closed: boolean, error: string): void {
    if (this.destroyed) return;
    this.received += data.length;
    if (error || this.received > MAX_BYTES) return void this.destroy(new TunnelError(error || "TOO_BIG"));
    if (data.length) this.push(data);
    if (closed) this.push(null);
  }
}

const tunnels = shared("tunnels", () => new Map<string, Tunnel>());

/** Программы бухгалтеров: соединяют свои магазины с налоговой, когда касса выключена. */
interface Agent {
  seenAt: number;
  waiting: Array<(tunnelId: string | null) => void>;
  /** Просьбы, пришедшие между двумя ожиданиями программы. */
  asked: string[];
}
const agents = shared("tunnel-agents", () => new Map<string, Agent>());
const AGENT_TTL_MS = 5_000;

const tillOf = (storeId: string) => onlineTills(storeId).find((till) => till.tunnel);
const agentOf = (storeId: string) => [...agents].find(([id, agent]) => isGuest(storeId, id) && (agent.waiting.length > 0 || Date.now() - agent.seenAt < AGENT_TTL_MS));

/** Есть ли через кого войти в налоговую прямо сейчас. */
export const tunnelReady = (storeId: string): boolean => Boolean(tillOf(storeId) ?? agentOf(storeId));

/** Соединение с налоговой через кассу магазина или программу его бухгалтера. `null`: на связи никого нет. */
export function openTunnel(storeId: string): Duplex | null {
  const till = tillOf(storeId);
  const [agentId, agent] = till ? [] : (agentOf(storeId) ?? []);
  if (!till && !agent) return null;
  const tunnel = new Tunnel(storeId, till ? till.terminalId : agentKey(agentId!));
  tunnels.set(tunnel.id, tunnel);
  if (till) enqueueJob({ id: tunnel.id, storeId, terminalId: till.terminalId, kind: "tunnel", userId: "", payload: { tunnelId: tunnel.id } });
  else {
    const next = agent!.waiting.shift();
    if (next) next(tunnel.id);
    else agent!.asked.push(tunnel.id);
  }
  return tunnel;
}

const agentKey = (accountantId: string) => `accountant:${accountantId}`;

/** Программа бухгалтера ждёт просьбу о соединении. */
export async function waitTunnel(accountantId: string, holdMs: number, signal?: AbortSignal): Promise<string | null> {
  const agent = agents.get(accountantId) ?? agents.set(accountantId, { seenAt: 0, waiting: [], asked: [] }).get(accountantId)!;
  agent.seenAt = Date.now();
  const ready = agent.asked.splice(0).filter((id) => tunnels.has(id));
  if (ready.length > 0) {
    agent.asked.push(...ready.slice(1));
    return ready[0]!;
  }
  return new Promise((resolve) => {
    const finish = (tunnelId: string | null) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      agent.waiting = agent.waiting.filter((waiter) => waiter !== finish);
      agent.seenAt = Date.now();
      resolve(tunnelId);
    };
    const stop = () => finish(null);
    const timer = setTimeout(stop, holdMs);
    signal?.addEventListener("abort", stop, { once: true });
    agent.waiting.push(finish);
  });
}

export function agentTunnel(accountantId: string, id: string): Tunnel | null {
  const tunnel = tunnels.get(id);
  return tunnel?.terminalId === agentKey(accountantId) ? tunnel : null;
}

/** Одна передача: забрать байты для налоговой или отдать её ответ. */
export async function relayTunnel(tunnel: Tunnel | null, body: { action?: string; data?: string; closed?: boolean; error?: string }, holdMs: number, signal?: AbortSignal): Promise<{ data: string; closed: boolean }> {
  if (!tunnel) return { data: "", closed: true };
  if (body.action === "read") return tunnel.pull(holdMs, signal);
  tunnel.give(Buffer.from(String(body.data ?? ""), "base64"), Boolean(body.closed), String(body.error ?? "").slice(0, 60));
  return { data: "", closed: tunnel.destroyed };
}

export function findTunnel(storeId: string, terminalId: string, id: string): Tunnel | null {
  const tunnel = tunnels.get(id);
  return tunnel?.storeId === storeId && tunnel.terminalId === terminalId ? tunnel : null;
}
