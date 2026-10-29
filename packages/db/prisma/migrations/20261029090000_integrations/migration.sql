
-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "integrationTokenHash" TEXT,
ADD COLUMN     "integrationTokenLast4" TEXT,
ADD COLUMN     "integrationTokenUsedAt" TIMESTAMP(3),
ADD COLUMN     "webhookEvents" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "webhookSecretEnc" TEXT,
ADD COLUMN     "webhookUrl" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Settings_integrationTokenHash_key" ON "Settings"("integrationTokenHash");

