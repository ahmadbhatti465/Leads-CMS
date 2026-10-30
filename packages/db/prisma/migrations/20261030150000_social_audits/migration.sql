-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "youtubeApiKeyEnc" TEXT,
ADD COLUMN     "youtubeApiKeyLast4" TEXT;

-- CreateTable
CREATE TABLE "SocialAudit" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "url" TEXT,
    "source" TEXT NOT NULL,
    "metrics" JSONB NOT NULL,
    "issues" JSONB NOT NULL,
    "score" INTEGER NOT NULL,
    "summary" TEXT,
    "hook" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SocialAudit_leadId_platform_createdAt_idx" ON "SocialAudit"("leadId", "platform", "createdAt");

-- AddForeignKey
ALTER TABLE "SocialAudit" ADD CONSTRAINT "SocialAudit_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
