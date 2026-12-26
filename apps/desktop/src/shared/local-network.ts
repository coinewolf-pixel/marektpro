import os from "node:os";

export interface LocalIpv4Interface {
  name: string;
  address: string;
  netmask: string;
  cidr: string;
  subnetPrefix: string;
  prefixLength: number;
}

export interface LocalNetworkInfo {
  interfaces: LocalIpv4Interface[];
  suggestedHdmHost: string;
}

type NetworkInterfaceMap = NodeJS.Dict<os.NetworkInterfaceInfo[]>;

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export function isIpv4Address(value: string): boolean {
  if (!IPV4_RE.test(value)) return false;
  return value.split(".").every((octet) => {
    const n = Number(octet);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

export function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((part) => Number(part));
  return (((parts[0] ?? 0) << 24) | ((parts[1] ?? 0) << 16) | ((parts[2] ?? 0) << 8) | (parts[3] ?? 0)) >>> 0;
}

export function intToIpv4(value: number): string {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

export function prefixLengthFromNetmask(netmask: string): number {
  if (!isIpv4Address(netmask)) return 24;
  const bits = ipv4ToInt(netmask).toString(2).padStart(32, "0");
  const firstZero = bits.indexOf("0");
  if (firstZero === -1) return 32;
  if (bits.slice(firstZero).includes("1")) return 24;
  return firstZero;
}

export function subnetPrefixFromAddress(address: string): string {
  return address.split(".").slice(0, 3).join(".");
}

export function cidrFromAddress(address: string, netmask: string): string {
  const prefixLength = prefixLengthFromNetmask(netmask);
  const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  const network = ipv4ToInt(address) & mask;
  return `${intToIpv4(network)}/${prefixLength}`;
}

function isIpv4Family(family: string | number): boolean {
  return family === "IPv4" || family === 4;
}

export function listLocalIpv4Interfaces(ifaces: NetworkInterfaceMap = os.networkInterfaces()): LocalIpv4Interface[] {
  const result: LocalIpv4Interface[] = [];
  const seen = new Set<string>();

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (!isIpv4Family(entry.family) || entry.internal) continue;
      if (!isIpv4Address(entry.address)) continue;
      if (entry.address.startsWith("169.254.")) continue;
      const key = `${name}:${entry.address}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const netmask = isIpv4Address(entry.netmask) ? entry.netmask : "255.255.255.0";
      const prefixLength = prefixLengthFromNetmask(netmask);
      result.push({
        name,
        address: entry.address,
        netmask,
        cidr: cidrFromAddress(entry.address, netmask),
        subnetPrefix: subnetPrefixFromAddress(entry.address),
        prefixLength,
      });
    }
  }

  return result.sort((a, b) => a.address.localeCompare(b.address, undefined, { numeric: true }));
}

export function suggestedHdmHost(interfaces: LocalIpv4Interface[]): string {
  const first = interfaces[0];
  if (!first) return "192.168.1.100";
  const lastOctet = Number(first.address.split(".")[3] ?? "0");
  const candidate = lastOctet === 100 ? 101 : 100;
  return `${first.subnetPrefix}.${candidate}`;
}

export function getLocalNetworkInfo(ifaces?: NetworkInterfaceMap): LocalNetworkInfo {
  const interfaces = listLocalIpv4Interfaces(ifaces);
  return {
    interfaces,
    suggestedHdmHost: suggestedHdmHost(interfaces),
  };
}

export function slash24Hosts(address: string): string[] {
  const prefix = subnetPrefixFromAddress(address);
  const hosts: string[] = [];
  for (let host = 1; host <= 254; host += 1) {
    hosts.push(`${prefix}.${host}`);
  }
  return hosts;
}
