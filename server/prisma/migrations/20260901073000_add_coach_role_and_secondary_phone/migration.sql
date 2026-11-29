-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'COACH';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "secondaryPhone" TEXT;

-- CreateTable
CREATE TABLE "_GroupCoaches" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "_GroupCoaches_AB_unique" ON "_GroupCoaches"("A", "B");

-- CreateIndex
CREATE INDEX "_GroupCoaches_B_index" ON "_GroupCoaches"("B");

-- CreateIndex
CREATE UNIQUE INDEX "User_secondaryPhone_key" ON "User"("secondaryPhone");

-- AddForeignKey
ALTER TABLE "_GroupCoaches" ADD CONSTRAINT "_GroupCoaches_A_fkey" FOREIGN KEY ("A") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_GroupCoaches" ADD CONSTRAINT "_GroupCoaches_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
