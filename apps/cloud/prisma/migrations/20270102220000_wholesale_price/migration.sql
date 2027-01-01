-- Оптовая цена
ALTER TABLE "Product" ADD COLUMN "wholesalePriceAmd" INTEGER, ADD COLUMN "wholesaleFromQty" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "Customer" ADD COLUMN "wholesale" BOOLEAN NOT NULL DEFAULT false;
