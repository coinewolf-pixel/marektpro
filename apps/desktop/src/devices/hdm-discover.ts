import net from "node:net";
import {
  listLocalIpv4Interfaces,
  slash24Hosts,
  type LocalIpv4Interface,
} from "../shared/local-network.js";

export const HDM_DISCOVER_DEFAULT_PORT = 1025;
export const HDM_DISCOVER_TIMEOUT_MS = 400;
export const HDM_DISCOVER_CONCURRENCY = 48;

export interface HdmDiscoverHit {
  ip: string;
  port: number;
  latencyMs: number;
}

export interface ProbeTcpResult {
  ok: boolean;
  latencyMs: number;
}

export interface ScanTcpHostsOptions {
  hosts: string[];
  port: number;
  timeoutMs?: number;
  concurrency?: number;
}

export interface DiscoverHdmOptions {
  port?: number;
  timeoutMs?: number;
  concurrency?: number;
  interfaces?: LocalIpv4Interface[];
  skipIps?: string[];
}

export function probeTcpPort(host: string, port: number, timeoutMs = HDM_DISCOVER_TIMEOUT_MS): Promise<ProbeTcpResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - started });
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function run(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index]!);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => run()));
  return results;
}

export async function scanTcpHosts(options: ScanTcpHostsOptions): Promise<HdmDiscoverHit[]> {
  const timeoutMs = options.timeoutMs ?? HDM_DISCOVER_TIMEOUT_MS;
  const concurrency = options.concurrency ?? HDM_DISCOVER_CONCURRENCY;
  const uniqueHosts = [...new Set(options.hosts.filter(Boolean))];
  const probes = await mapPool(uniqueHosts, concurrency, async (ip) => {
    const probe = await probeTcpPort(ip, options.port, timeoutMs);
    return probe.ok ? { ip, port: options.port, latencyMs: probe.latencyMs } : null;
  });
  return probes
    .filter((hit): hit is HdmDiscoverHit => hit !== null)
    .sort((a, b) => a.latencyMs - b.latencyMs || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
}

export function collectDiscoverHosts(interfaces: LocalIpv4Interface[], skipIps: Iterable<string> = []): string[] {
  const skip = new Set([...skipIps, ...interfaces.map((iface) => iface.address)]);
  const hosts = new Set<string>();
  for (const iface of interfaces) {
    for (const host of slash24Hosts(iface.address)) {
      if (!skip.has(host)) hosts.add(host);
    }
  }
  return [...hosts];
}

export async function discoverHdmOnLan(options: DiscoverHdmOptions = {}): Promise<HdmDiscoverHit[]> {
  const interfaces = options.interfaces ?? listLocalIpv4Interfaces();
  const skipIps = options.skipIps ?? interfaces.map((iface) => iface.address);
  const hosts = collectDiscoverHosts(interfaces, skipIps);
  return scanTcpHosts({
    hosts,
    port: options.port && options.port > 0 ? options.port : HDM_DISCOVER_DEFAULT_PORT,
    timeoutMs: options.timeoutMs ?? HDM_DISCOVER_TIMEOUT_MS,
    concurrency: options.concurrency ?? HDM_DISCOVER_CONCURRENCY,
  });
}
