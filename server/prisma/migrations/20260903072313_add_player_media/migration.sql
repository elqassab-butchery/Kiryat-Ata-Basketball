-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('PHOTO', 'VIDEO');

-- AlterTable
ALTER TABLE "Child" ADD COLUMN     "photoPublicId" TEXT;

-- CreateTable
CREATE TABLE "PlayerMedia" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "kind" "MediaKind" NOT NULL DEFAULT 'VIDEO',
    "url" TEXT NOT NULL,
    "publicId" TEXT,
    "thumbnailUrl" TEXT,
    "title" TEXT,
    "durationSec" INTEGER,
    "bytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayerMedia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayerMedia_childId_createdAt_idx" ON "PlayerMedia"("childId", "createdAt");

-- AddForeignKey
ALTER TABLE "PlayerMedia" ADD CONSTRAINT "PlayerMedia_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerMedia" ADD CONSTRAINT "PlayerMedia_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
