-- Приход по счёту e-Invoicing: какой товар магазина стоит за строкой счёта поставщика.
ALTER TABLE "Delivery" ADD COLUMN "otherAmd" DECIMAL(14,2) NOT NULL DEFAULT 0;
CREATE TABLE "SupplierItem" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "supplierTin" TEXT NOT NULL,
  "itemKey" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "factor" DECIMAL(12,3) NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SupplierItem_storeId_supplierTin_itemKey_key" ON "SupplierItem"("storeId", "supplierTin", "itemKey");
ALTER TABLE "SupplierItem" ADD CONSTRAINT "SupplierItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
