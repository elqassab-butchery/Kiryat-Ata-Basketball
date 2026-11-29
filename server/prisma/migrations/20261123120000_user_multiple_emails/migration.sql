-- An account may hold several email addresses (comma-separated), and the same
-- address may sit on more than one account: one person can run several
-- sports. The column is therefore no longer unique.
DROP INDEX IF EXISTS "User_email_key";
CREATE INDEX IF NOT EXISTS "User_email_idx" ON "User"("email");
