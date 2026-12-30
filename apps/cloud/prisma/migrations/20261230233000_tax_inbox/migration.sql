-- Счета из e-Invoicing: вход магазина и загруженные счета.
CREATE TABLE "TaxAccount" (
  "storeId" TEXT NOT NULL,
  "tin" TEXT NOT NULL,
  "login" TEXT NOT NULL,
  "password" TEXT NOT NULL,
  "blocked" BOOLEAN NOT NULL DEFAULT false,
  "error" TEXT NOT NULL DEFAULT '',
  "syncedAt" TIMESTAMP(3),
  "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaxAccount_pkey" PRIMARY KEY ("storeId")
);
ALTER TABLE "TaxAccount" ADD CONSTRAINT "TaxAccount_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "TaxInvoice" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "taxId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "doc" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaxInvoice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TaxInvoice_storeId_taxId_key" ON "TaxInvoice"("storeId", "taxId");
CREATE INDEX "TaxInvoice_storeId_day_idx" ON "TaxInvoice"("storeId", "day");
ALTER TABLE "TaxInvoice" ADD CONSTRAINT "TaxInvoice_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
