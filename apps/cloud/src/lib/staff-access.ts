import type { Role } from "@marketpro/shared";
import type { User } from "./types";

/**
 * Кто сейчас работает в магазинах и с какой ролью. Обновляется при каждом чтении базы, как и список приостановленных.
 * В самой сессии роль записана на момент входа: без этой сверки уволенный сотрудник работал бы до конца её срока.
 */
let roles: Map<string, Role> | null = null;

export function rememberStaffRoles(users: User[]): void {
  roles = new Map(users.map((user) => [user.id, user.role]));
}

/** `undefined`: базу ещё не читали; `null`: такого сотрудника больше нет. */
export function currentStaffRole(userId: string): Role | null | undefined {
  return roles ? (roles.get(userId) ?? null) : undefined;
}
