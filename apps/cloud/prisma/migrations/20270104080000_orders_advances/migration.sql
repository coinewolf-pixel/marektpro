-- Заказы с авансом. Аванс хранится отдельно от чеков продажи: выручкой он становится, когда заказ выдали
ALTER TABLE "Store" ADD COLUMN "takesOrders" BOOLEAN;
ALTER TABLE "Receipt" ADD COLUMN "prepaidAmd" DECIMAL(14,2) NOT NULL DEFAULT 0, ADD COLUMN "orderId" TEXT;
CREATE TABLE "CustomerOrder" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "dueOn" TEXT NOT NULL,
    "dueTime" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "lines" JSONB NOT NULL,
    "totalAmd" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "receiptId" TEXT,
    "author" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerOrder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CustomerOrder_storeId_status_idx" ON "CustomerOrder"("storeId", "status");
CREATE INDEX "CustomerOrder_storeId_updatedAt_idx" ON "CustomerOrder"("storeId", "updatedAt");
ALTER TABLE "CustomerOrder" ADD CONSTRAINT "CustomerOrder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "Advance" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "orderId" TEXT,
    "customerId" TEXT,
    "returnOf" TEXT,
    "cashAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "cardAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "hdmCrn" TEXT,
    "hdmRseq" INTEGER,
    "hdmFiscal" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Advance_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Advance_storeId_orderId_idx" ON "Advance"("storeId", "orderId");
CREATE INDEX "Advance_storeId_customerId_idx" ON "Advance"("storeId", "customerId");
CREATE INDEX "Advance_storeId_createdAt_idx" ON "Advance"("storeId", "createdAt");
CREATE INDEX "Advance_storeId_hdmRseq_idx" ON "Advance"("storeId", "hdmRseq");
CREATE INDEX "Advance_shiftId_idx" ON "Advance"("shiftId");
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
