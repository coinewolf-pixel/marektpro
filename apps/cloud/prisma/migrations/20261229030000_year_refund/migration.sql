-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "monthlyAmd" INTEGER,
ADD COLUMN     "refundAmd" INTEGER,
ADD COLUMN     "refundedAt" TIMESTAMP(3),
ADD COLUMN     "startsAt" TIMESTAMP(3);
