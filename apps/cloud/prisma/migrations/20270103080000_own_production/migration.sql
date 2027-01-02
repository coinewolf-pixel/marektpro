-- Своё производство: рецепты, сырьё и выпечка
ALTER TYPE "StockMoveType" ADD VALUE 'produce_in';
ALTER TYPE "StockMoveType" ADD VALUE 'produce_out';
ALTER TABLE "Product" ADD COLUMN "isMaterial" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "Recipe" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "yieldQty" DECIMAL(12,3) NOT NULL,
    "lines" JSONB NOT NULL,
    "shelfDays" INTEGER,
    "deletedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recipe_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Recipe_storeId_productId_key" ON "Recipe"("storeId", "productId");
ALTER TABLE "Recipe" ADD CONSTRAINT "Recipe_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Налог с оборота: у своего производства другая ставка
ALTER TABLE "TaxQuarter" ADD COLUMN "makeKinds" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "makeExtraSalesAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "makeExtraCostsAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "makeCarriedAmd" DECIMAL(14,2) NOT NULL DEFAULT 0;
