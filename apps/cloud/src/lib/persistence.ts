import { assertProductionDatabase, memoryStoreAllowed, prismaEnabled } from "./db-mode";
import { mutateMemoryDb, readMemoryDb, resetMemoryStore } from "./memory-store";
import {
  loadDatabaseFromPrisma,
  persistDatabaseToPrisma,
  resetPrismaStore,
  withPrismaTransaction,
} from "./prisma-store";
import type { DatabaseShape } from "./types";

assertProductionDatabase();

export async function readDb(): Promise<DatabaseShape> {
  if (prismaEnabled()) return loadDatabaseFromPrisma();
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return readMemoryDb();
}

export async function mutateDb<T>(fn: (db: DatabaseShape) => T): Promise<T> {
  if (prismaEnabled()) {
    return withPrismaTransaction(async (tx) => {
      const db = await loadDatabaseFromPrisma(tx);
      const result = fn(db);
      await persistDatabaseToPrisma(db, tx);
      return result;
    });
  }
  if (!memoryStoreAllowed()) {
    throw new Error("DATABASE_URL is required outside isolated tests.");
  }
  return mutateMemoryDb(fn);
}

export async function resetStoreForTests(db?: DatabaseShape): Promise<void> {
  if (prismaEnabled()) {
    await resetPrismaStore();
    if (db) await persistDatabaseToPrisma(db);
    return;
  }
  resetMemoryStore(db);
}
