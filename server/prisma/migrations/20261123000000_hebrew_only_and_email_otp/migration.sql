-- Hebrew only: the club no longer offers an Arabic interface. Every account
-- moves to Hebrew and the enum loses its "ar" value. The *Ar text columns on
-- other tables stay as storage (the app writes the Hebrew into them), so no
-- content is lost.
UPDATE "User" SET "locale" = 'he' WHERE "locale" <> 'he';

ALTER TABLE "User" ALTER COLUMN "locale" DROP DEFAULT;
ALTER TYPE "Locale" RENAME TO "Locale_old";
CREATE TYPE "Locale" AS ENUM ('he');
ALTER TABLE "User" ALTER COLUMN "locale" TYPE "Locale" USING ("locale"::text::"Locale");
ALTER TABLE "User" ALTER COLUMN "locale" SET DEFAULT 'he';
DROP TYPE "Locale_old";

-- Login codes go by email: remember which address a code was sent to.
ALTER TABLE "OtpCode" ADD COLUMN "email" TEXT;
