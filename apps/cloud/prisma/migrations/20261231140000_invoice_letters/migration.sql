-- Письма о заказе и об оплате: хранятся, пока не уйдут, даже если почта временно не работает.
CREATE TABLE "InvoiceLetter" (
  "billNo" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "tries" INTEGER NOT NULL DEFAULT 0,
  "nextAt" TIMESTAMP(3),
  "error" TEXT,
  "sentAt" TIMESTAMP(3),
  CONSTRAINT "InvoiceLetter_pkey" PRIMARY KEY ("billNo")
);
CREATE INDEX "InvoiceLetter_nextAt_idx" ON "InvoiceLetter"("nextAt");
ALTER TABLE "InvoiceLetter" ADD CONSTRAINT "InvoiceLetter_billNo_fkey" FOREIGN KEY ("billNo") REFERENCES "Invoice"("billNo") ON DELETE CASCADE ON UPDATE CASCADE;
