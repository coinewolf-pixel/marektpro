-- Скидки по правилам и карты покупателей
ALTER TABLE "Store" ADD COLUMN "cashierDiscountMax" INTEGER NOT NULL DEFAULT 100, ADD COLUMN "newCardPct" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "Receipt" ADD COLUMN "customerId" TEXT;
ALTER TABLE "ReceiptItem" ADD COLUMN "discountBy" TEXT;
CREATE INDEX "Receipt_storeId_customerId_idx" ON "Receipt"("storeId", "customerId");

CREATE TABLE "DiscountRule" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pct" DECIMAL(5,2) NOT NULL,
    "target" TEXT NOT NULL,
    "targetIds" JSONB NOT NULL DEFAULT '[]',
    "from" TEXT,
    "to" TEXT,
    "days" JSONB NOT NULL DEFAULT '[]',
    "timeFrom" TEXT,
    "timeTo" TEXT,
    "minQty" DECIMAL(12,3) NOT NULL DEFAULT 1,
    "cardOnly" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscountRule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DiscountRule_storeId_idx" ON "DiscountRule"("storeId");
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL DEFAULT '',
    "pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Customer_storeId_idx" ON "Customer"("storeId");
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
