-- решение владельца от 30.12.2026: тариф «1 магазин, 1 касса» 2 900 ֏ в месяц вместо 4 900. Остальные тарифы прежние.
UPDATE "TariffPlan" SET "priceAmd" = 2900, "nextPriceAmd" = NULL, "nextExtraTillAmd" = NULL, "nextPriceAt" = NULL, "updatedAt" = now() WHERE "code" = 'start';
