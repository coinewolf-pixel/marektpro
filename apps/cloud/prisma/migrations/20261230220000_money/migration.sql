-- Деньги магазина: расходы и строки выписки, которые ещё нужно разобрать.
CREATE TABLE "Expense" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amountAmd" DECIMAL(14,2) NOT NULL,
  "method" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "author" TEXT NOT NULL DEFAULT '',
  "canceledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Expense_storeId_day_idx" ON "Expense"("storeId", "day");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "MoneyLine" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "amountAmd" DECIMAL(14,2) NOT NULL,
  "party" TEXT NOT NULL DEFAULT '',
  "details" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL DEFAULT 'new',
  "refId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MoneyLine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MoneyLine_storeId_key_key" ON "MoneyLine"("storeId", "key");
CREATE INDEX "MoneyLine_storeId_state_idx" ON "MoneyLine"("storeId", "state");
ALTER TABLE "MoneyLine" ADD CONSTRAINT "MoneyLine_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
