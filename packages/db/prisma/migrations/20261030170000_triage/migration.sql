-- AlterTable
ALTER TABLE "Audit" ADD COLUMN     "depth" TEXT NOT NULL DEFAULT 'full';

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "triageRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "autoTriage" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "deepAuditAi" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "deepAuditMinScore" INTEGER NOT NULL DEFAULT 45;
