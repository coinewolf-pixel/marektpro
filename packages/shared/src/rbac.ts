export type Role = "cashier" | "warehouse" | "accountant" | "manager" | "owner";

export type Permission =
  | "pos"          // sell, scan, hold/resume queues, view retail sale prices
  | "pos_return"   // process customer returns
  | "stock"        // receive stock, write-offs, Excel import, product create/edit/delete
  | "cost_view"    // view purchase cost prices, supplier invoices, profit margins
  | "shift_admin"  // X/Z-report, cash in/out, shift totals, dashboard, store & ՀԴՄ settings
  | "reports"      // period reports and Excel for the accountant (cost columns need cost_view)
  | "payables"     // suppliers: payments, opening debt, contacts; expenses and bank statement
  | "tax_account"  // connect the store's e-Invoicing login (tax service)
  | "discounts"    // discount rules, customer cards and how much a cashier may take off
  | "audit"        // action journal: who changed prices, goods, staff and settings
  | "staff"        // create/manage staff accounts
  | "billing";     // subscription, invoices, plan changes

/**
 * Single source of truth for MarketPro RBAC.
 * Кассир видит только кассу, кладовщик (оператор) только товары и склад, бухгалтер только отчёты, владелец всё.
 * Both backend/IPC handlers AND UI controls MUST enforce hasPermission(role, perm).
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  cashier: ["pos"],
  warehouse: ["stock", "cost_view"],
  accountant: ["reports", "cost_view", "payables", "tax_account"],
  manager: ["pos", "pos_return", "stock", "shift_admin", "reports", "discounts", "staff"],
  owner: ["pos", "pos_return", "stock", "cost_view", "shift_admin", "reports", "payables", "tax_account", "discounts", "audit", "staff", "billing"],
} as const;

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new Error(`Forbidden: role '${role}' lacks permission '${permission}'`);
  }
}

export function isRole(value: string): value is Role {
  return value === "cashier" || value === "warehouse" || value === "accountant" || value === "manager" || value === "owner";
}
