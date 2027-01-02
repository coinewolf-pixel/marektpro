-- Продажа в долг: лимит в карте покупателя и неоплаченная часть чека
ALTER TABLE "Customer" ADD COLUMN "creditLimitAmd" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Receipt" ADD COLUMN "creditAmd" DECIMAL(14,2) NOT NULL DEFAULT 0;
CREATE INDEX "Receipt_storeId_creditAmd_idx" ON "Receipt"("storeId", "creditAmd");
