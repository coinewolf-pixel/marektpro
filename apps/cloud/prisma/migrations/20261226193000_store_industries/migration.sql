-- AlterTable
ALTER TABLE "Store" ADD COLUMN "industries" TEXT[] DEFAULT ARRAY['grocery']::TEXT[];
ALTER TABLE "Store" ADD COLUMN "allIndustries" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MasterCatalogItem" ADD COLUMN "industry" TEXT NOT NULL DEFAULT 'grocery';

-- CreateIndex
CREATE INDEX "MasterCatalogItem_industry_idx" ON "MasterCatalogItem"("industry");
