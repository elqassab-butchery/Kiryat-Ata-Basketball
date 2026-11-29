-- CreateEnum
CREATE TYPE "EventType" AS ENUM ('HOME_GAME', 'AWAY_GAME');

-- CreateEnum
CREATE TYPE "RideChoice" AS ENUM ('RIDE', 'SELF');

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "type" "EventType" NOT NULL,
    "opponentAr" TEXT,
    "opponentHe" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "locationAr" TEXT,
    "locationHe" TEXT,
    "notesAr" TEXT,
    "notesHe" TEXT,
    "rideMeetAt" TIMESTAMP(3),
    "rideMeetLocationAr" TEXT,
    "rideMeetLocationHe" TEXT,
    "sendWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RideSignup" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "choice" "RideChoice" NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RideSignup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Event_groupId_startsAt_idx" ON "Event"("groupId", "startsAt");

-- CreateIndex
CREATE INDEX "RideSignup_eventId_idx" ON "RideSignup"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "RideSignup_eventId_childId_key" ON "RideSignup"("eventId", "childId");

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideSignup" ADD CONSTRAINT "RideSignup_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RideSignup" ADD CONSTRAINT "RideSignup_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;
