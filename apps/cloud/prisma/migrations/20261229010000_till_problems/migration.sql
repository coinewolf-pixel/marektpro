-- CreateIndex
CREATE INDEX "SyncEvent_eventType_receivedAt_idx" ON "SyncEvent"("eventType", "receivedAt");
