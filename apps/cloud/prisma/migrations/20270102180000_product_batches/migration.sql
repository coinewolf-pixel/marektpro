-- Сроки годности
CREATE TABLE "ProductBatch" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "expiresOn" TEXT NOT NULL,
    "qty" DECIMAL(12,3) NOT NULL,
    "deliveryId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProductBatch_storeId_closedAt_expiresOn_idx" ON "ProductBatch"("storeId", "closedAt", "expiresOn");
ALTER TABLE "ProductBatch" ADD CONSTRAINT "ProductBatch_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
