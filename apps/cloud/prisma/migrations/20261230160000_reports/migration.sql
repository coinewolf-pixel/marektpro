-- Отчёты: роль бухгалтера, закупочная цена в день продажи и остаток до пересчёта.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'accountant' BEFORE 'manager';
ALTER TABLE "ReceiptItem" ADD COLUMN "costPriceAmd" DECIMAL(14,2);
ALTER TABLE "StockMove" ADD COLUMN "beforeQty" DECIMAL(12,3);
CREATE INDEX "StockMove_storeId_branchId_createdAt_idx" ON "StockMove"("storeId", "branchId", "createdAt");
