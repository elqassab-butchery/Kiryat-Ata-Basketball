-- Direct-marketing consent per channel, given at sign-up.
ALTER TABLE "User" ADD COLUMN "marketingWhatsapp" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "marketingEmail" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "marketingConsentAt" TIMESTAMP(3);
