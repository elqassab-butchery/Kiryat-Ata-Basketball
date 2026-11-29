-- Families can sign themselves up, and the club decides; children can be given
-- a login of their own.
--
-- Two things that were previously impossible and one that was previously too
-- easy: until now any phone number that passed an OTP became a parent of the
-- club on the spot, with nobody told.

-- A child's own login. Separate from the guardian's account because it sees a
-- different club: practices and their own card, never money.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'PLAYER';

CREATE TYPE "Approval" AS ENUM ('PENDING', 'APPROVED', 'DECLINED');

-- Default PENDING so an account can only ever be admitted on purpose. Every
-- account that already exists is a family the club let in by hand, so they are
-- backfilled to APPROVED in the same transaction — before the default can
-- strand anybody at the waiting screen.
ALTER TABLE "User"
  ADD COLUMN "approval" "Approval" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "playerChildId" TEXT;

UPDATE "User" SET "approval" = 'APPROVED', "approvedAt" = "createdAt";

CREATE UNIQUE INDEX "User_playerChildId_key" ON "User"("playerChildId");
CREATE INDEX "User_approval_idx" ON "User"("approval");

-- ON DELETE CASCADE: removing a child takes their login with it. A login that
-- outlived its player would be an account belonging to nobody.
ALTER TABLE "User"
  ADD CONSTRAINT "User_playerChildId_fkey"
  FOREIGN KEY ("playerChildId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The request itself. Children live here rather than in Child until approval,
-- so a declined request leaves nothing behind in the roster.
CREATE TABLE "RegistrationRequest" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "Approval" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "reviewNote" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RegistrationRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RegistrationRequest_userId_key" ON "RegistrationRequest"("userId");
CREATE INDEX "RegistrationRequest_status_idx" ON "RegistrationRequest"("status");

CREATE TABLE "RegistrationRequestChild" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "firstName" TEXT NOT NULL,
  "lastName" TEXT NOT NULL,
  "birthDate" TIMESTAMP(3),
  "gender" "Gender" NOT NULL,
  "grade" "Grade" NOT NULL,
  "preferredGroupId" TEXT,
  CONSTRAINT "RegistrationRequestChild_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RegistrationRequestChild_requestId_idx" ON "RegistrationRequestChild"("requestId");

ALTER TABLE "RegistrationRequest"
  ADD CONSTRAINT "RegistrationRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- SET NULL, not CASCADE: who reviewed a request is history, and it should
-- survive that admin's account being removed.
ALTER TABLE "RegistrationRequest"
  ADD CONSTRAINT "RegistrationRequest_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "RegistrationRequestChild"
  ADD CONSTRAINT "RegistrationRequestChild_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "RegistrationRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The team is a request, not a commitment: if it is deleted the ask simply
-- loses its preference rather than taking the request down with it.
ALTER TABLE "RegistrationRequestChild"
  ADD CONSTRAINT "RegistrationRequestChild_preferredGroupId_fkey"
  FOREIGN KEY ("preferredGroupId") REFERENCES "Group"("id") ON DELETE SET NULL ON UPDATE CASCADE;
