-- Поставщики: карточки, оплаты, возврат товара поставщику.
ALTER TYPE "StockMoveType" ADD VALUE IF NOT EXISTS 'supplier_return';
ALTER TABLE "Delivery" ADD COLUMN "originalId" TEXT, ADD COLUMN "inDebt" BOOLEAN NOT NULL DEFAULT true;
-- прошлые приходы магазины оплачивали, не записывая: показать их долгом было бы неправдой
UPDATE "Delivery" SET "inDebt" = false;
CREATE TABLE "Supplier" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "tin" TEXT NOT NULL DEFAULT '',
  "phone" TEXT NOT NULL DEFAULT '',
  "note" TEXT NOT NULL DEFAULT '',
  "openingAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SupplierPayment" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "supplierKey" TEXT NOT NULL,
  "amountAmd" DECIMAL(14,2) NOT NULL,
  "method" TEXT NOT NULL,
  "paidOn" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "author" TEXT NOT NULL DEFAULT '',
  "deliveryId" TEXT,
  "canceledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Supplier_storeId_key_key" ON "Supplier"("storeId", "key");
CREATE INDEX "SupplierPayment_storeId_supplierKey_idx" ON "SupplierPayment"("storeId", "supplierKey");
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
