import { hasPermission, isRole, type Role } from "@marketpro/shared";
import type { DesktopSettings, UserRecord } from "./types.js";

export type DesktopGate = "activate" | "pin" | "set-pin" | "pos";

export interface DesktopSessionSnapshot {
  bound: boolean;
  user: UserRecord | null;
  users: UserRecord[];
  settings: Pick<DesktopSettings, "terminalId" | "apiToken" | "storeId" | "cloudUrl">;
}

export function isTerminalBound(settings: Pick<DesktopSettings, "terminalId" | "apiToken" | "storeId">): boolean {
  return Boolean(settings.terminalId && settings.apiToken && settings.storeId);
}

export function normalizeStaffRole(role: string | null | undefined): Role {
  return role && isRole(role) ? role : "cashier";
}

export function resolveDesktopGate(snapshot: DesktopSessionSnapshot): DesktopGate {
  if (!snapshot.bound && !isTerminalBound(snapshot.settings)) return "activate";
  if (!snapshot.user) return "pin";
  if (!snapshot.user.hasPin) return "set-pin";
  return "pos";
}

export function canOpenHardware(role: Role | null | undefined): boolean {
  return Boolean(role && hasPermission(role, "shift_admin"));
}

export function canManageProducts(role: Role | null | undefined): boolean {
  return Boolean(role && hasPermission(role, "stock"));
}

export function canViewCost(role: Role | null | undefined): boolean {
  return Boolean(role && hasPermission(role, "cost_view"));
}

export function visiblePosTabs(role: Role | null | undefined): Array<"pos" | "receipts" | "shift" | "products" | "hardware"> {
  if (!role) return [];
  const tabs: Array<"pos" | "receipts" | "shift" | "products" | "hardware"> = [];
  if (hasPermission(role, "pos") || hasPermission(role, "stock")) tabs.push("pos");
  if (hasPermission(role, "pos")) {
    tabs.push("receipts", "shift");
  }
  if (hasPermission(role, "pos") || hasPermission(role, "stock")) tabs.push("products");
  if (hasPermission(role, "shift_admin")) tabs.push("hardware");
  return tabs;
}
