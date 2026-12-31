-- Короткий ID бухгалтера: он даёт его магазину вместо почты. Прежние бухгалтеры получают ID при следующем входе.
ALTER TABLE "Accountant" ADD COLUMN "shortId" TEXT;
CREATE UNIQUE INDEX "Accountant_shortId_key" ON "Accountant"("shortId");
