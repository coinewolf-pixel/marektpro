-- фирма (марка) товара: заполняется из открытой базы штрихкодов или вручную
ALTER TABLE "Product" ADD COLUMN "brand" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MasterCatalogItem" ADD COLUMN "brand" TEXT NOT NULL DEFAULT '';
