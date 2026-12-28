-- Приход по накладной поставщика; закупочная цена до сотых, как в накладной.
-- AlterTable
ALTER TABLE "Product" ALTER COLUMN "costPriceAmd" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "StockMove" ALTER COLUMN "costPriceAmd" SET DATA TYPE DECIMAL(14,2);

-- CreateTable
CREATE TABLE "Delivery" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "supplier" TEXT NOT NULL DEFAULT '',
    "number" TEXT NOT NULL DEFAULT '',
    "invoiceDate" TEXT,
    "totalAmd" DECIMAL(14,2) NOT NULL,
    "positions" INTEGER NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Delivery_storeId_createdAt_idx" ON "Delivery"("storeId", "createdAt");

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Прежние приёмки списком тоже попадают в журнал приходов.
INSERT INTO "Delivery" ("id", "storeId", "branchId", "totalAmd", "positions", "createdAt")
SELECT regexp_replace("id", ':[0-9]+$', ''), MIN("storeId"), MIN("branchId"), SUM(ROUND("qty" * COALESCE("costPriceAmd", 0), 2)), COUNT(*), MIN("createdAt")
FROM "StockMove"
WHERE "type" = 'receive' AND "id" ~ ':[0-9]+$'
GROUP BY 1;
