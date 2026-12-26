/**
 * Persistence mode for MarketPro Cloud.
 * Production always requires PostgreSQL. JSON files are never used.
 */
function isNextProductionBuild(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

export function assertProductionDatabase(): void {
  if (isNextProductionBuild()) return;
  if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is required when NODE_ENV=production. MarketPro Cloud cannot start without PostgreSQL."
    );
  }
}

export function prismaEnabled(): boolean {
  assertProductionDatabase();
  if (process.env.NODE_ENV === "test" && process.env.MARKETPRO_TEST_PRISMA !== "1") {
    return false;
  }
  return Boolean(process.env.DATABASE_URL);
}

export function memoryStoreAllowed(): boolean {
  assertProductionDatabase();
  if (process.env.DATABASE_URL) return false;
  return process.env.NODE_ENV === "test" || process.env.NODE_ENV !== "production";
}
