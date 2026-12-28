import { PrismaClient } from "@prisma/client";
import { prismaEnabled } from "./db-mode";

const globalForPrisma = globalThis as unknown as { marketproPrisma?: PrismaClient };

/**
 * По умолчанию Prisma держит 5 соединений на двухъядерном сервере, и сотня касс встаёт в очередь к ним.
 * Больше 15 не берём: Postgres общий с другими сайтами сервера.
 */
function pooled(url: string): string {
  if (/[?&]connection_limit=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}connection_limit=15&pool_timeout=20`;
}

export function getPrismaClient(): PrismaClient {
  if (!prismaEnabled()) {
    throw new Error("PrismaClient requested without DATABASE_URL");
  }
  if (!globalForPrisma.marketproPrisma) {
    globalForPrisma.marketproPrisma = new PrismaClient({ datasourceUrl: pooled(process.env.DATABASE_URL!) });
  }
  return globalForPrisma.marketproPrisma;
}
