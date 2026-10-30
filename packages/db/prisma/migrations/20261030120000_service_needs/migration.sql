-- AlterTable
ALTER TABLE "Audit" ADD COLUMN     "fit" JSONB,
ADD COLUMN     "needs" JSONB;

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "needs" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "offeredServices" TEXT[] DEFAULT ARRAY[]::TEXT[];
