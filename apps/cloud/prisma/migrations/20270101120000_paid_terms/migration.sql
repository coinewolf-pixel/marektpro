-- Условия тарифа на день оплаты: уменьшение тарифа не трогает тех, кто уже заплатил
ALTER TABLE "Subscription" ADD COLUMN "paidBranches" INTEGER, ADD COLUMN "paidTerminals" INTEGER, ADD COLUMN "paidUntil" TIMESTAMP(3);
-- Те, у кого срок оплачен сейчас, платили за нынешние условия
UPDATE "Subscription" s SET "paidBranches" = p."maxBranches", "paidTerminals" = p."maxTerminals", "paidUntil" = s."currentPeriodEnd"
FROM "TariffPlan" p WHERE p."code" = s."planId" AND s."status" <> 'trial' AND s."currentPeriodEnd" > CURRENT_TIMESTAMP;
