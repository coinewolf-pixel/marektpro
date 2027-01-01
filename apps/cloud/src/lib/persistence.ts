import { journaledChange } from "./audit";
import { catalogSeed } from "./catalog-seed-state";
import { assertProductionDatabase, memoryStoreAllowed, prismaEnabled } from "./db-mode";
import { guarded, type DbScope } from "./db-scope";
import { mutateMemoryDb, readMemoryDb, resetMemoryStore } from "./memory-store";
import {
  loadAccess,
  loadDatabaseFromPrisma,
  mutatePrismaDatabase,
  persistDatabaseToPrisma,
  resetPrismaStore,
} from "./prisma-store";
import { rememberStaffRoles } from "./staff-access";
import { rememberStoreStatuses } from "./store-status";
import type { AccessRows, DatabaseShape } from "./types";

assertProductionDatabase();

function rememberAccess(db: AccessRows): void {
  rememberStoreStatuses(db.stores);
  rememberStaffRoles(db.stores, db.users);
}

/**
 * При запуске узнаём, кто где работает и какие магазины приостановлены. Каждая операция читает только свой магазин,
 * поэтому без этого уволенный сотрудник успел бы сделать одно действие после перезапуска сайта.
 */
export async function warmAccess(): Promise<void> {
  if (prismaEnabled()) rememberAccess(await loadAccess());
}

/** Часть базы, нужная операции. Без `scope` читается всё: так можно только в тестах. */
export async function readDb(scope: DbScope | null = null): Promise<DatabaseShape> {
  const db = await loadDb(scope);
  rememberAccess(db);
  return scope ? guarded(db, scope) : db;
}

async function loadDb(scope: DbScope | null): Promise<DatabaseShape> {
  if (prismaEnabled()) return loadDatabaseFromPrisma(scope);
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return readMemoryDb(scope);
}

export function mutateDb<T>(fn: (db: DatabaseShape) => T): Promise<T>;
export function mutateDb<T>(scope: DbScope, fn: (db: DatabaseShape) => T): Promise<T>;
export async function mutateDb<T>(first: DbScope | ((db: DatabaseShape) => T), second?: (db: DatabaseShape) => T): Promise<T> {
  const scope = typeof first === "function" ? null : first;
  const fn = journaledChange(scope, typeof first === "function" ? first : second!);
  if (prismaEnabled()) {
    const { result, db } = await mutatePrismaDatabase(scope, fn);
    rememberAccess(db);
    return result;
  }
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return mutateMemoryDb(scope, fn, rememberAccess);
}

export async function resetStoreForTests(db?: DatabaseShape): Promise<void> {
  catalogSeed.done = false;
  if (prismaEnabled()) {
    await resetPrismaStore();
    if (db) await persistDatabaseToPrisma(db);
    return;
  }
  resetMemoryStore(db);
}
