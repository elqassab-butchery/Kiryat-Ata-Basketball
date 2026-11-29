-- Every receipt needs its own unique serial. The existing receiptNumber is the
-- paper book reference typed by hand, and already contains a duplicate, so it
-- cannot be the one that guarantees uniqueness.
ALTER TABLE "Payment" ADD COLUMN "receiptSerial" INTEGER;

-- A sequence rather than max()+1: two payments recorded at the same moment must
-- never be handed the same serial.
CREATE SEQUENCE IF NOT EXISTS "payment_receipt_serial_seq" AS INTEGER START WITH 1;

-- Backfill in the order the money was actually taken, so the serials read in
-- the same order as the club's own history.
WITH ordered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "paidAt" ASC, "createdAt" ASC) AS n
  FROM "Payment"
)
UPDATE "Payment" p
   SET "receiptSerial" = ordered.n
  FROM ordered
 WHERE p."id" = ordered."id";

-- Move the sequence past everything already assigned.
SELECT setval(
  'payment_receipt_serial_seq',
  COALESCE((SELECT MAX("receiptSerial") FROM "Payment"), 0) + 1,
  false
);

CREATE UNIQUE INDEX "Payment_receiptSerial_key" ON "Payment"("receiptSerial");
