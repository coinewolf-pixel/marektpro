import { randomUUID } from "node:crypto";
import { Duplex } from "node:stream";
import { enqueueJob, onlineTills } from "./print-bridge";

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
    tunnels().delete(this.id);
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

const holder = globalThis as unknown as { __mpTunnels?: Map<string, Tunnel> };
const tunnels = () => (holder.__mpTunnels ??= new Map());

export const tunnelTill = (storeId: string) => onlineTills(storeId).find((till) => till.tunnel);

/** Соединение с налоговой через кассу, которая сейчас на связи. `null`: такой кассы нет. */
export function openTunnel(storeId: string): Duplex | null {
  const till = tunnelTill(storeId);
  if (!till) return null;
  const tunnel = new Tunnel(storeId, till.terminalId);
  tunnels().set(tunnel.id, tunnel);
  enqueueJob({ id: tunnel.id, storeId, terminalId: till.terminalId, kind: "tunnel", userId: "", payload: { tunnelId: tunnel.id } });
  return tunnel;
}

export function findTunnel(storeId: string, terminalId: string, id: string): Tunnel | null {
  const tunnel = tunnels().get(id);
  return tunnel?.storeId === storeId && tunnel.terminalId === terminalId ? tunnel : null;
}
