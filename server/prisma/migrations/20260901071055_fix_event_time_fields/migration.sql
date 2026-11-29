/*
  Warnings:

  - You are about to drop the column `rideMeetAt` on the `Event` table. All the data in the column will be lost.
  - You are about to drop the column `rideMeetLocationAr` on the `Event` table. All the data in the column will be lost.
  - You are about to drop the column `rideMeetLocationHe` on the `Event` table. All the data in the column will be lost.
  - You are about to drop the column `startsAt` on the `Event` table. All the data in the column will be lost.
  - Added the required column `date` to the `Event` table without a default value. This is not possible if the table is not empty.
  - Added the required column `time` to the `Event` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "Event_groupId_startsAt_idx";

-- AlterTable
ALTER TABLE "Event" DROP COLUMN "rideMeetAt",
DROP COLUMN "rideMeetLocationAr",
DROP COLUMN "rideMeetLocationHe",
DROP COLUMN "startsAt",
ADD COLUMN     "date" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "rideLocationAr" TEXT,
ADD COLUMN     "rideLocationHe" TEXT,
ADD COLUMN     "rideTime" TEXT,
ADD COLUMN     "time" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "Event_groupId_date_idx" ON "Event"("groupId", "date");
