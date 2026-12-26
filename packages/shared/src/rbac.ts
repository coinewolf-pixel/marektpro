export type Role = "cashier" | "manager" | "owner";

export type Permission =
  | "pos"          // sell, scan, hold/resume queues, view retail sale prices
  | "pos_return"   // process customer returns
  | "stock"        // receive stock, write-offs, Excel import, product create/edit/delete
  | "cost_view"    // view purchase cost prices, supplier invoices, profit margins
  | "shift_admin"; // Z-report, cash reconciliation, store & ՀԴՄ settings

/**
 * Single source of truth for MarketPro RBAC.
 * Both backend/IPC handlers AND UI controls MUST enforce hasPermission(role, perm).
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  cashier: ["pos"],
  manager: ["pos", "pos_return", "stock", "shift_admin"],
  owner: ["pos", "pos_return", "stock", "cost_view", "shift_admin"],
} as const;

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new Error(`Forbidden: role '${role}' lacks permission '${permission}'`);
  }
}
