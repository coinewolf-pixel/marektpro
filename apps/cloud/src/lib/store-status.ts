import { DomainError } from "./domain-error";
import { shared } from "./shared-state";
import type { Store } from "./types";

/**
 * Приостановленные магазины. Список обновляется при каждом чтении магазина, поэтому проверка сессии
 * не делает отдельного запроса.
 */
const suspended = shared("suspended", () => new Set<string>());

export function rememberStoreStatuses(stores: Array<Pick<Store, "id" | "status">>): void {
  for (const store of stores) {
    if (store.status === "suspended") suspended.add(store.id);
    else suspended.delete(store.id);
  }
}

export function isStoreSuspended(storeId: string): boolean {
  return suspended.has(storeId);
}

export const STORE_SUSPENDED = {
  error: "store_suspended",
  messageHy: "Խանութի հասանելիությունը կասեցված է։ Վճարեք բաժանորդագրությունը կամ գրեք MarketPro աջակցությանը։",
  messageRu: "Доступ магазина приостановлен. Оплатите подписку или напишите в поддержку MarketPro.",
} as const;

export function assertStoreActive(store: Pick<Store, "status">): void {
  if (store.status === "suspended") {
    throw new DomainError(STORE_SUSPENDED.error, 403, STORE_SUSPENDED.messageHy, STORE_SUSPENDED.messageRu);
  }
}
