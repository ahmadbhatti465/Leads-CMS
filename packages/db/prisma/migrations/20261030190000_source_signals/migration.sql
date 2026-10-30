-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "intentSignals" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sourceNeeds" TEXT[] DEFAULT ARRAY[]::TEXT[];
