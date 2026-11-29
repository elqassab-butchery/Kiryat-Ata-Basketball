-- A family can answer a camp invitation with "not this time".
ALTER TYPE "CampRegistrationStatus" ADD VALUE IF NOT EXISTS 'DECLINED';

-- When the camp's invitation last went out.
ALTER TABLE "Camp" ADD COLUMN IF NOT EXISTS "invitedAt" TIMESTAMP(3);
