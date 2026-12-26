/**
 * Test-only compatibility wrapper. Production persistence is PostgreSQL via Prisma.
 * JSON files are never written.
 */
import { mutateDb, readDb, resetStoreForTests } from "./persistence";
import { emptyDatabase, type DatabaseShape } from "./types";

export { readDb, mutateDb };

export function resetFileStoreForTests(db: DatabaseShape = emptyDatabase()): void {
  void resetStoreForTests(db);
}

export async function resetFileStoreForTestsAsync(db: DatabaseShape = emptyDatabase()): Promise<void> {
  await resetStoreForTests(db);
}
