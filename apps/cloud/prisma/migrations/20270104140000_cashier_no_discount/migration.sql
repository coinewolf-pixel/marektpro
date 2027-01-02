-- Кассир сам скидку не ставит: её дают акция, карта или код покупателя. Разрешить ему уступать может владелец в кабинете.
-- 100 стояло у всех по умолчанию; выбранный владельцем предел (3, 5, 10 % и так далее) остаётся.
ALTER TABLE "Store" ALTER COLUMN "cashierDiscountMax" SET DEFAULT 0;
UPDATE "Store" SET "cashierDiscountMax" = 0 WHERE "cashierDiscountMax" = 100;
