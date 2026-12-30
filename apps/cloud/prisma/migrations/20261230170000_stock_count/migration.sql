-- Инвентаризация: документ с излишком и недостачей в том же журнале, что и приходы.
ALTER TABLE "Delivery" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'receive',
  ADD COLUMN "surplusAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "shortageAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "author" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Delivery_storeId_kind_createdAt_idx" ON "Delivery"("storeId", "kind", "createdAt");
