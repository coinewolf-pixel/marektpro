-- чек, пробитый прямо на ՀԴՄ, ищем по его номеру: второй раз он не записывается
CREATE INDEX "Receipt_storeId_hdmRseq_idx" ON "Receipt"("storeId", "hdmRseq");
