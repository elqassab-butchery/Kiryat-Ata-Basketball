-- Receipts are numbered book/receipt, six to a book: 0019/1 … 0019/6, then
-- 0020/1. The serial is now one running count across every book, so serial s
-- is book ceil(s/6), receipt ((s-1) % 6) + 1 — 0019/3 is serial 111.
--
-- Until now the serial was printed as "0017/<serial>" and never rolled over to
-- the next book, so admins kept typing the real number by hand. Every payment
-- that holds a serial is renumbered to the receipt actually handed out.

-- The typed book/receipt number, where there is one, is the real receipt.
UPDATE "Payment"
   SET "receiptSerial" = (split_part("receiptNumber", '/', 1)::int - 1) * 6
                         + split_part("receiptNumber", '/', 2)::int,
       "receiptNumber" = lpad(split_part("receiptNumber", '/', 1), 4, '0')
                         || '/' || split_part("receiptNumber", '/', 2)
 WHERE "receiptSerial" IS NOT NULL
   AND "receiptNumber" ~ '^[0-9]+/[1-6]$';

-- Serial 6 was the first electronic receipt, printed as 0017/6.
UPDATE "Payment"
   SET "receiptSerial" = 102, "receiptNumber" = '0017/6'
 WHERE "receiptSerial" = 6 AND "receiptNumber" IS NULL;

-- Any other old-style serial (below book 17) was never handed out as a receipt.
UPDATE "Payment"
   SET "receiptSerial" = NULL
 WHERE "receiptSerial" < 97 AND "receiptNumber" IS NULL;

-- The next receipt is 0019/3, or later if one already exists past it.
SELECT setval(
  'payment_receipt_serial_seq',
  GREATEST(COALESCE((SELECT MAX("receiptSerial") FROM "Payment"), 0) + 1, 111),
  false
);
