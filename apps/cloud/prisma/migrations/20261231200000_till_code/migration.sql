-- Короткий код товара на кассе
ALTER TABLE "Product" ADD COLUMN "tillCode" TEXT;
CREATE INDEX "Product_storeId_tillCode_idx" ON "Product"("storeId", "tillCode");
