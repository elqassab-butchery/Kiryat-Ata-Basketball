-- Twilio status callbacks and inbound messages look a row up by provider SID.
CREATE INDEX "NotificationLog_providerRef_idx" ON "NotificationLog"("providerRef");
