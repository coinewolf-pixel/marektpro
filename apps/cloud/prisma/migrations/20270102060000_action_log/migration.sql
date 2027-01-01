-- Журнал действий: кто и что изменил
CREATE TABLE "ActionLog" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "who" TEXT NOT NULL DEFAULT '',
    "whoId" TEXT,
    "till" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "titleRu" TEXT NOT NULL DEFAULT '',
    "changes" JSONB NOT NULL DEFAULT '[]',
    "qty" DECIMAL(12,3) NOT NULL DEFAULT 1,
    "unit" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "amountAmd" DECIMAL(14,2),

    CONSTRAINT "ActionLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ActionLog_storeId_at_idx" ON "ActionLog"("storeId", "at");
ALTER TABLE "ActionLog" ADD CONSTRAINT "ActionLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
