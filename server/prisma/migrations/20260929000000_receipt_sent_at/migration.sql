-- When the family was last sent this receipt on WhatsApp, so the admin can see
-- which receipts still need sending and is asked before sending one twice.
ALTER TABLE "Payment" ADD COLUMN "receiptSentAt" TIMESTAMP(3);

-- Backfill from the message log. A receipt notice sent through the WhatsApp
-- template carries the payment id as its button variable, which pins it to
-- exactly one payment.
UPDATE "Payment" p
   SET "receiptSentAt" = sent.at
  FROM (
    SELECT "contentVariables"->>'5' AS payment_id, MAX("createdAt") AS at
      FROM "NotificationLog"
     WHERE "template" = 'receipt_notice' AND "status" <> 'FAILED'
     GROUP BY 1
  ) sent
 WHERE p."id" = sent.payment_id;

-- Earlier notices went out as plain text without that variable. Those were
-- sent the moment the payment was recorded, to the family it belongs to.
UPDATE "Payment" p
   SET "receiptSentAt" = l."createdAt"
  FROM "Subscription" s, "Child" c, "NotificationLog" l
 WHERE p."receiptSentAt" IS NULL
   AND s."id" = p."subscriptionId"
   AND c."id" = s."childId"
   AND l."template" = 'receipt_notice'
   AND l."status" <> 'FAILED'
   AND l."contentVariables" IS NULL
   AND l."userId" = c."parentId"
   AND l."createdAt" BETWEEN p."createdAt" AND p."createdAt" + INTERVAL '1 minute';
