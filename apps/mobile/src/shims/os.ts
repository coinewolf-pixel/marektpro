import { native } from "../native";

interface Address {
  name: string;
  address: string;
  netmask: string;
}

export function networkInterfaces() {
  const list = JSON.parse(native().networks()) as Address[];
  return Object.fromEntries(list.map(({ name, address, netmask }) => [name, [{ address, netmask, family: "IPv4", internal: false, mac: "", cidr: null }]]));
}

export default { networkInterfaces };
