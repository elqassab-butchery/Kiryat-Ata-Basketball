-- Multi-sport: the club runs several sports (ענפים), each with its own
-- seasons, teams, prices and admins.

-- CreateTable
CREATE TABLE "Sport" (
    "id" TEXT NOT NULL,
    "nameHe" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "icon" TEXT NOT NULL DEFAULT '🏅',
    "color" TEXT NOT NULL DEFAULT '#243B73',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sport_pkey" PRIMARY KEY ("id")
);

-- Existing data (from the single-sport version) becomes basketball.
INSERT INTO "Sport" ("id", "nameHe", "nameAr", "icon", "color", "sortOrder", "updatedAt")
VALUES ('basketball', 'כדורסל', 'كرة السلة', '🏀', '#E8A84A', 1, CURRENT_TIMESTAMP);

-- AlterTable
ALTER TABLE "Season" ADD COLUMN "sportId" TEXT NOT NULL DEFAULT 'basketball';
ALTER TABLE "Season" ALTER COLUMN "sportId" DROP DEFAULT;
ALTER TABLE "User" ADD COLUMN "sportId" TEXT;
ALTER TABLE "RegistrationRequest" ADD COLUMN "sportId" TEXT;
ALTER TABLE "Announcement" ADD COLUMN "sportId" TEXT;
ALTER TABLE "NotificationLog" ADD COLUMN "sportId" TEXT;

UPDATE "Announcement" SET "sportId" = 'basketball';

-- DropIndex / CreateIndex
DROP INDEX "Season_isActive_idx";
CREATE INDEX "Season_sportId_isActive_idx" ON "Season"("sportId", "isActive");
CREATE INDEX "User_sportId_idx" ON "User"("sportId");

-- AddForeignKey
ALTER TABLE "Season" ADD CONSTRAINT "Season_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RegistrationRequest" ADD CONSTRAINT "RegistrationRequest_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the public API locked down, as the earlier migration does for every table.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'ALTER TABLE public."Sport" ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public."Sport" FROM anon, authenticated';
  END IF;
END $$;
