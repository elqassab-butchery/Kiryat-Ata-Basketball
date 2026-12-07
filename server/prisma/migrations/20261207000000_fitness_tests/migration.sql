-- CreateTable
CREATE TABLE "FitnessTest" (
    "id" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "measuredAt" DATE NOT NULL,
    "heightCm" DECIMAL(5,1),
    "weightKg" DECIMAL(5,1),
    "bodyFatPct" DECIMAL(4,1),
    "broadJumpCm" DECIMAL(5,1),
    "verticalJumpCm" DECIMAL(5,1),
    "sprintSec" DECIMAL(5,2),
    "notes" TEXT,
    "recordedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FitnessTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FitnessTest_measuredAt_idx" ON "FitnessTest"("measuredAt");

-- CreateIndex
CREATE UNIQUE INDEX "FitnessTest_childId_measuredAt_key" ON "FitnessTest"("childId", "measuredAt");

-- AddForeignKey
ALTER TABLE "FitnessTest" ADD CONSTRAINT "FitnessTest_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;

