-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "extraTills" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "months" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "validUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "extraTills" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "TariffPlan" ADD COLUMN     "extraTillAmd" INTEGER NOT NULL DEFAULT 0;


-- Новые цены (решение владельца от 28.12.2026). Уже оплаченные сроки не меняются.
UPDATE "TariffPlan" SET "priceAmd" = 4900, "updatedAt" = now() WHERE "code" = 'start';
UPDATE "TariffPlan" SET "priceAmd" = 9900, "extraTillAmd" = 2900, "updatedAt" = now() WHERE "code" = 'pro';
UPDATE "TariffPlan" SET "nameHy" = '1 խանութ, մինչև 3 դրամարկղ', "nameRu" = '1 магазин, до 3 касс' WHERE "code" = 'pro' AND "nameRu" = '1 магазин, несколько касс';

-- Кто уже платит за сеть, сохраняет прежние 5 филиалов и 10 касс.
UPDATE "Subscription" SET "maxBranches" = COALESCE("maxBranches", 5), "maxTerminals" = COALESCE("maxTerminals", 10)
  WHERE "planId" = 'network' AND "status" IN ('active', 'grace')
    AND EXISTS (SELECT 1 FROM "TariffPlan" WHERE "code" = 'network' AND "maxBranches" = 5 AND "maxTerminals" = 10);
UPDATE "TariffPlan" SET "priceAmd" = 14900, "maxBranches" = 3, "maxTerminals" = 3, "extraTillAmd" = 2900, "updatedAt" = now() WHERE "code" = 'network';
UPDATE "TariffPlan" SET "nameHy" = 'Մինչև 3 մասնաճյուղ, յուրաքանչյուրում 1 դրամարկղ', "nameRu" = 'До 3 филиалов, в каждом 1 касса' WHERE "code" = 'network' AND "nameRu" = 'Сеть магазинов + несколько касс';
