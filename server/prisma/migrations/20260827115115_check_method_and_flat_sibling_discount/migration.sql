-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'CHECK';

-- AlterTable
ALTER TABLE "PricePlan" ADD COLUMN     "siblingDiscountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;
