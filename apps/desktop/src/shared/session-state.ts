import { hasPermission, isRole, type Permission, type Role } from "@marketpro/shared";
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

/** Кабинет сайта в программе: всем, кроме кассира. */
export function canOpenCabinet(role: Role | null | undefined): boolean {
  return Boolean(role && (["stock", "shift_admin", "reports", "payables"] as const).some((permission) => hasPermission(role, permission)));
}

export type PosTab = "pos" | "receipts" | "shift" | "products" | "problems" | "hardware";

const TAB_PERMISSION: ReadonlyArray<[PosTab, Permission]> = [
  ["pos", "pos"],
  ["receipts", "pos_return"],
  ["shift", "shift_admin"],
  ["products", "stock"],
  ["problems", "shift_admin"],
  ["hardware", "shift_admin"],
];

/** Кассир видит только кассу, кладовщик только товары и приёмку, владелец и менеджер всё. */
export function visiblePosTabs(role: Role | null | undefined): PosTab[] {
  if (!role) return [];
  return TAB_PERMISSION.filter(([, permission]) => hasPermission(role, permission)).map(([tab]) => tab);
}
