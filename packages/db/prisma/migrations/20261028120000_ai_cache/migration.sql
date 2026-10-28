-- DropIndex
DROP INDEX "Interaction_embedding_idx";

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "research" JSONB,
ADD COLUMN     "researchedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Script" ADD COLUMN     "inputHash" TEXT,
ADD COLUMN     "sequence" INTEGER;

-- CreateIndex
CREATE INDEX "Script_leadId_inputHash_idx" ON "Script"("leadId", "inputHash");

