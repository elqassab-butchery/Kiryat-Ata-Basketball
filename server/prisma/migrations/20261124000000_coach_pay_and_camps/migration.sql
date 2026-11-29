-- CreateEnum
CREATE TYPE "CoachPayType" AS ENUM ('MONTHLY', 'HOURLY');

-- CreateEnum
CREATE TYPE "CoachPayStatus" AS ENUM ('DUE', 'PAID');

-- CreateEnum
CREATE TYPE "CampKind" AS ENUM ('PASSOVER', 'SUMMER', 'OTHER');

-- CreateEnum
CREATE TYPE "CampRegistrationStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');

-- CreateTable
CREATE TABLE "CoachPayRate" (
    "userId" TEXT NOT NULL,
    "payType" "CoachPayType" NOT NULL DEFAULT 'HOURLY',
    "rate" DECIMAL(10,2) NOT NULL,
    "notes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachPayRate_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "CoachPayment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "hours" DECIMAL(6,2),
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "CoachPayStatus" NOT NULL DEFAULT 'DUE',
    "paidAt" TIMESTAMP(3),
    "method" "PaymentMethod",
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Camp" (
    "id" TEXT NOT NULL,
    "sportId" TEXT,
    "kind" "CampKind" NOT NULL DEFAULT 'OTHER',
    "nameHe" TEXT NOT NULL,
    "descriptionHe" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "dailyStart" TEXT NOT NULL DEFAULT '08:00',
    "dailyEnd" TEXT NOT NULL DEFAULT '13:00',
    "locationHe" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "siblingDiscount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "capacity" INTEGER NOT NULL DEFAULT 60,
    "grades" "Grade"[],
    "registrationOpen" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Camp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampRegistration" (
    "id" TEXT NOT NULL,
    "campId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "status" "CampRegistrationStatus" NOT NULL DEFAULT 'PENDING',
    "price" DECIMAL(10,2) NOT NULL,
    "paidAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "paidAt" TIMESTAMP(3),
    "method" "PaymentMethod",
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CoachPayment_month_idx" ON "CoachPayment"("month");

-- CreateIndex
CREATE UNIQUE INDEX "CoachPayment_userId_month_key" ON "CoachPayment"("userId", "month");

-- CreateIndex
CREATE INDEX "Camp_startDate_idx" ON "Camp"("startDate");

-- CreateIndex
CREATE INDEX "CampRegistration_childId_idx" ON "CampRegistration"("childId");

-- CreateIndex
CREATE UNIQUE INDEX "CampRegistration_campId_childId_key" ON "CampRegistration"("campId", "childId");

-- AddForeignKey
ALTER TABLE "CoachPayRate" ADD CONSTRAINT "CoachPayRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachPayment" ADD CONSTRAINT "CoachPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Camp" ADD CONSTRAINT "Camp_sportId_fkey" FOREIGN KEY ("sportId") REFERENCES "Sport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampRegistration" ADD CONSTRAINT "CampRegistration_campId_fkey" FOREIGN KEY ("campId") REFERENCES "Camp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampRegistration" ADD CONSTRAINT "CampRegistration_childId_fkey" FOREIGN KEY ("childId") REFERENCES "Child"("id") ON DELETE CASCADE ON UPDATE CASCADE;

