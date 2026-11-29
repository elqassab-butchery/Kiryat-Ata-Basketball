-- A club-wide announcement is hundreds of messages. Sending them inside the
-- HTTP request meant hundreds of sequential Twilio calls before the response,
-- which on a free Render instance times out part-way through with no record of
-- where it stopped. Queued rows carry everything needed to send them later, so
-- NotificationLog becomes the outbox as well as the log.
ALTER TABLE "NotificationLog"
  ADD COLUMN "contentSid"       TEXT,
  ADD COLUMN "contentVariables" JSONB;

-- The drain: oldest queued message on a channel, first.
CREATE INDEX "NotificationLog_status_channel_createdAt_idx"
  ON "NotificationLog"("status", "channel", "createdAt");
