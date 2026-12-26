-- AlterTable
ALTER TABLE "Product" ADD COLUMN "isQuickTile" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MasterCatalogItem" ALTER COLUMN "barcode" DROP NOT NULL;
ALTER TABLE "MasterCatalogItem" ADD COLUMN "categoryHy" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MasterCatalogItem" ADD COLUMN "categoryRu" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MasterCatalogItem" ADD COLUMN "defaultQuickTile" BOOLEAN NOT NULL DEFAULT false;
