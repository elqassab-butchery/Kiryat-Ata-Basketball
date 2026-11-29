-- Two-way WhatsApp: the club's number both sends and receives, so a logged
-- message needs a direction, a read marker and somewhere to keep an attachment.
CREATE TYPE "MessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');

ALTER TABLE "NotificationLog"
  ADD COLUMN "direction" "MessageDirection" NOT NULL DEFAULT 'OUTBOUND',
  ADD COLUMN "readAt"    TIMESTAMP(3),
  ADD COLUMN "mediaUrl"  TEXT,
  ADD COLUMN "mediaType" TEXT;

-- Inbound rows written before this column existed are identifiable only by the
-- template name the webhook gave them.
UPDATE "NotificationLog"
   SET "direction" = 'INBOUND'
 WHERE "template" IN ('inbound', 'inbound_optout');

-- The conversation list and the thread view both slice by number and date.
CREATE INDEX "NotificationLog_toPhone_createdAt_idx" ON "NotificationLog"("toPhone", "createdAt");
