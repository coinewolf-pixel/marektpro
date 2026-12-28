import type { Role } from "@marketpro/shared";
import type { AccessRows } from "./types";

/**
 * Кто сейчас работает в магазинах и с какой ролью. Обновляется при каждом чтении магазина, как и список приостановленных.
 * В самой сессии роль записана на момент входа: без этой сверки уволенный сотрудник работал бы до конца её срока.
 */
const byStore = new Map<string, Map<string, Role>>();

export function rememberStaffRoles(stores: AccessRows["stores"], users: AccessRows["users"]): void {
  for (const store of stores) byStore.set(store.id, new Map());
  for (const user of users) byStore.get(user.storeId)?.set(user.id, user.role);
}

/** `undefined`: магазин ещё не читали; `null`: такого сотрудника больше нет. */
export function currentStaffRole(storeId: string, userId: string): Role | null | undefined {
  const roles = byStore.get(storeId);
  return roles ? (roles.get(userId) ?? null) : undefined;
}
