-- CreateIndex
CREATE INDEX "Branch_storeId_idx" ON "Branch"("storeId");

-- CreateIndex
CREATE INDEX "BranchStock_productId_idx" ON "BranchStock"("productId");

-- CreateIndex
CREATE INDEX "CashOp_shiftId_idx" ON "CashOp"("shiftId");

-- CreateIndex
CREATE INDEX "Invoice_organizationId_idx" ON "Invoice"("organizationId");

-- CreateIndex
CREATE INDEX "Product_storeId_updatedAt_idx" ON "Product"("storeId", "updatedAt");

-- CreateIndex
CREATE INDEX "ProductBarcode_productId_idx" ON "ProductBarcode"("productId");

-- CreateIndex
CREATE INDEX "Receipt_storeId_createdAt_idx" ON "Receipt"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "Receipt_shiftId_idx" ON "Receipt"("shiftId");

-- CreateIndex
CREATE INDEX "ReceiptItem_receiptId_idx" ON "ReceiptItem"("receiptId");

-- CreateIndex
CREATE INDEX "Shift_storeId_openedAt_idx" ON "Shift"("storeId", "openedAt");

-- CreateIndex
CREATE INDEX "StockMove_storeId_createdAt_idx" ON "StockMove"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "Store_organizationId_idx" ON "Store"("organizationId");

-- CreateIndex
CREATE INDEX "SyncEvent_storeId_terminalId_receivedAt_idx" ON "SyncEvent"("storeId", "terminalId", "receivedAt");

-- CreateIndex
CREATE INDEX "User_organizationId_idx" ON "User"("organizationId");

