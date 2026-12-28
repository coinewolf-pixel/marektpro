import { assertProductionDatabase, memoryStoreAllowed, prismaEnabled } from "./db-mode";
import { mutateMemoryDb, readMemoryDb, resetMemoryStore } from "./memory-store";
import {
  loadDatabaseFromPrisma,
  mutatePrismaDatabase,
  persistDatabaseToPrisma,
  resetPrismaStore,
} from "./prisma-store";
import { rememberStoreStatuses } from "./store-status";
import type { DatabaseShape } from "./types";

assertProductionDatabase();

export async function readDb(): Promise<DatabaseShape> {
  const db = await loadDb();
  rememberStoreStatuses(db.stores);
  return db;
}

async function loadDb(): Promise<DatabaseShape> {
  if (prismaEnabled()) return loadDatabaseFromPrisma();
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return readMemoryDb();
}

export async function mutateDb<T>(fn: (db: DatabaseShape) => T): Promise<T> {
  if (prismaEnabled()) {
    const { result, db } = await mutatePrismaDatabase(fn);
    rememberStoreStatuses(db.stores);
    return result;
  }
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return mutateMemoryDb((db) => {
    const result = fn(db);
    rememberStoreStatuses(db.stores);
    return result;
  });
}

export async function resetStoreForTests(db?: DatabaseShape): Promise<void> {
  if (prismaEnabled()) {
    await resetPrismaStore();
    if (db) await persistDatabaseToPrisma(db);
    return;
  }
  resetMemoryStore(db);
}
