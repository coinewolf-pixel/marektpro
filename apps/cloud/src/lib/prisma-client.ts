import { PrismaClient } from "@prisma/client";
import { prismaEnabled } from "./db-mode";

const globalForPrisma = globalThis as unknown as { marketproPrisma?: PrismaClient };

export function getPrismaClient(): PrismaClient {
  if (!prismaEnabled()) {
    throw new Error("PrismaClient requested without DATABASE_URL");
  }
  if (!globalForPrisma.marketproPrisma) {
    globalForPrisma.marketproPrisma = new PrismaClient();
  }
  return globalForPrisma.marketproPrisma;
}
