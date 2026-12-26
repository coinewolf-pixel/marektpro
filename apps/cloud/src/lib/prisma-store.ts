/**
 * Prisma adapter entry. When DATABASE_URL is configured the generated client can
 * persist the same tenant records. Local preview uses the file-backed store.
 */
export function prismaEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export async function getPrisma() {
  if (!prismaEnabled()) return null;
  const { PrismaClient } = await import("@prisma/client");
  return new PrismaClient();
}
