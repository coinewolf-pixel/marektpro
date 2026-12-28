-- Суммы чеков до сотых, как в ՀԴՄ: весовой товар и скидки дают доли драма.
-- AlterTable
ALTER TABLE "Receipt" ALTER COLUMN "totalAmd" SET DATA TYPE DECIMAL(14,2),
ALTER COLUMN "cashAmd" SET DATA TYPE DECIMAL(14,2),
ALTER COLUMN "cardAmd" SET DATA TYPE DECIMAL(14,2),
ALTER COLUMN "idramAmd" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "ReceiptItem" ALTER COLUMN "discountAmd" SET DATA TYPE DECIMAL(14,2),
ALTER COLUMN "lineTotalAmd" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "Shift" ALTER COLUMN "expectedCashAmd" SET DATA TYPE DECIMAL(14,2);
