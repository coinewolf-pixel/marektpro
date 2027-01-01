-- Налог с оборота за квартал: что бухгалтер добавил и отметил сам
CREATE TABLE "TaxQuarter" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "quarter" TEXT NOT NULL,
    "extraSalesAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "extraCostsAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "carriedAmd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "kinds" JSONB NOT NULL DEFAULT '[]',
    "marks" JSONB NOT NULL DEFAULT '{}',
    "author" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxQuarter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TaxQuarter_storeId_quarter_key" ON "TaxQuarter"("storeId", "quarter");
ALTER TABLE "TaxQuarter" ADD CONSTRAINT "TaxQuarter_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
