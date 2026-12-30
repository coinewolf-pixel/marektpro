-- Бухгалтер с несколькими магазинами: свой вход, а доступ даёт каждый магазин отдельно.
ALTER TYPE "OtpPurpose" ADD VALUE 'accountant';
CREATE TABLE "Accountant" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "locale" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Accountant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Accountant_email_key" ON "Accountant"("email");
CREATE TABLE "AccountantAccess" (
  "storeId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccountantAccess_pkey" PRIMARY KEY ("storeId", "email")
);
CREATE INDEX "AccountantAccess_email_idx" ON "AccountantAccess"("email");
ALTER TABLE "AccountantAccess" ADD CONSTRAINT "AccountantAccess_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
