import os from "node:os";
import { describe, expect, it } from "vitest";
import {
  cidrFromAddress,
  getLocalNetworkInfo,
  listLocalIpv4Interfaces,
  prefixLengthFromNetmask,
  slash24Hosts,
  suggestedHdmHost,
} from "../shared/local-network";

function iface(
  address: string,
  extras: Partial<os.NetworkInterfaceInfo> = {}
): os.NetworkInterfaceInfo {
  return {
    address,
    netmask: extras.netmask ?? "255.255.255.0",
    family: extras.family ?? "IPv4",
    mac: extras.mac ?? "00:11:22:33:44:55",
    internal: extras.internal ?? false,
    cidr: extras.cidr ?? `${address}/24`,
    ...(extras.scopeid !== undefined ? { scopeid: extras.scopeid } : {}),
  } as os.NetworkInterfaceInfo;
}

describe("local IPv4 interface helper", () => {
  it("returns non-internal IPv4 interfaces with CIDR and /24 prefix", () => {
    const listed = listLocalIpv4Interfaces({
      lo: [iface("127.0.0.1", { internal: true, netmask: "255.0.0.0", cidr: "127.0.0.1/8" })],
      Ethernet: [iface("192.168.10.42")],
      "Wi-Fi": [
        iface("10.0.0.15", { netmask: "255.255.255.0" }),
        iface("fe80::1", { family: "IPv6", netmask: "ffff:ffff:ffff:ffff::", cidr: "fe80::1/64" }),
      ],
      APIPA: [iface("169.254.12.8")],
    });

    expect(listed).toEqual([
      {
        name: "Wi-Fi",
        address: "10.0.0.15",
        netmask: "255.255.255.0",
        cidr: "10.0.0.0/24",
        subnetPrefix: "10.0.0",
        prefixLength: 24,
      },
      {
        name: "Ethernet",
        address: "192.168.10.42",
        netmask: "255.255.255.0",
        cidr: "192.168.10.0/24",
        subnetPrefix: "192.168.10",
        prefixLength: 24,
      },
    ]);
  });

  it("derives a placeholder ՀԴՄ host from the PC subnet", () => {
    const interfaces = listLocalIpv4Interfaces({
      Ethernet: [iface("192.168.10.42")],
    });
    expect(suggestedHdmHost(interfaces)).toBe("192.168.10.100");
    expect(suggestedHdmHost(listLocalIpv4Interfaces({ Ethernet: [iface("192.168.10.100")] }))).toBe("192.168.10.101");
    expect(suggestedHdmHost([])).toBe("192.168.1.100");
  });

  it("computes prefix length, CIDR, and /24 host lists", () => {
    expect(prefixLengthFromNetmask("255.255.255.0")).toBe(24);
    expect(prefixLengthFromNetmask("255.255.0.0")).toBe(16);
    expect(cidrFromAddress("192.168.10.42", "255.255.255.0")).toBe("192.168.10.0/24");
    const hosts = slash24Hosts("192.168.10.42");
    expect(hosts).toHaveLength(254);
    expect(hosts[0]).toBe("192.168.10.1");
    expect(hosts[253]).toBe("192.168.10.254");
    expect(hosts).not.toContain("192.168.10.0");
    expect(hosts).not.toContain("192.168.10.255");
  });

  it("reads the current machine interfaces without throwing", () => {
    const info = getLocalNetworkInfo();
    expect(Array.isArray(info.interfaces)).toBe(true);
    expect(info.suggestedHdmHost).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    for (const entry of info.interfaces) {
      expect(entry.address).not.toBe("127.0.0.1");
      expect(entry.subnetPrefix.split(".")).toHaveLength(3);
    }
  });
});
