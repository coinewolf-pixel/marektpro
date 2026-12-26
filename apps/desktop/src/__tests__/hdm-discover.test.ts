import net from "node:net";
import { describe, expect, it } from "vitest";
import {
  collectDiscoverHosts,
  probeTcpPort,
  scanTcpHosts,
} from "../devices/hdm-discover";
import type { LocalIpv4Interface } from "../shared/local-network";

async function listenLocal(): Promise<{ server: net.Server; port: number }> {
  const server = net.createServer((socket) => {
    socket.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return { server, port: address.port };
}

async function closeServer(server: net.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

describe("ՀԴՄ TCP scanner helper", () => {
  it("finds a local listener and skips closed hosts", async () => {
    const { server, port } = await listenLocal();
    try {
      const open = await probeTcpPort("127.0.0.1", port, 400);
      expect(open.ok).toBe(true);
      expect(open.latencyMs).toBeGreaterThanOrEqual(0);

      const closed = await probeTcpPort("127.0.0.1", 1, 200);
      expect(closed.ok).toBe(false);

      const hits = await scanTcpHosts({
        hosts: ["127.0.0.1", "192.0.2.1"],
        port,
        timeoutMs: 350,
        concurrency: 8,
      });
      expect(hits).toEqual([
        expect.objectContaining({ ip: "127.0.0.1", port }),
      ]);
      expect(hits[0]?.latencyMs).toBeGreaterThanOrEqual(0);
    } finally {
      await closeServer(server);
    }
  });

  it("builds /24 scan targets and skips the PC own IP", () => {
    const interfaces: LocalIpv4Interface[] = [
      {
        name: "Ethernet",
        address: "192.168.10.42",
        netmask: "255.255.255.0",
        cidr: "192.168.10.0/24",
        subnetPrefix: "192.168.10",
        prefixLength: 24,
      },
    ];
    const hosts = collectDiscoverHosts(interfaces);
    expect(hosts).toHaveLength(253);
    expect(hosts).toContain("192.168.10.1");
    expect(hosts).toContain("192.168.10.100");
    expect(hosts).not.toContain("192.168.10.42");
    expect(hosts).not.toContain("192.168.10.0");
  });
});
