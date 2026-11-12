-- OpenRouter replaces OpenAI and Anthropic as AI providers.

-- Keys and per-agent choices for the removed providers can't be used any more.
DELETE FROM "ApiKey" WHERE "provider"::text IN ('OPENAI', 'ANTHROPIC');
UPDATE "Settings" SET "defaultModels" = "defaultModels" - 'OPENAI' - 'ANTHROPIC';
UPDATE "Settings" s SET "agentOverrides" = (
  SELECT COALESCE(jsonb_object_agg(k, CASE WHEN v->>'provider' IN ('OPENAI', 'ANTHROPIC')
                                           THEN jsonb_build_object('provider', '', 'model', '') ELSE v END), '{}'::jsonb)
  FROM jsonb_each(s."agentOverrides") AS e(k, v)
);

-- AlterEnum
BEGIN;
CREATE TYPE "AiProvider_new" AS ENUM ('GEMINI', 'OPENCODE', 'OPENROUTER');
ALTER TABLE "public"."Settings" ALTER COLUMN "defaultProvider" DROP DEFAULT;
ALTER TABLE "Settings" ALTER COLUMN "defaultProvider" TYPE "AiProvider_new"
  USING (CASE WHEN "defaultProvider"::text IN ('OPENAI', 'ANTHROPIC') THEN 'OPENROUTER' ELSE "defaultProvider"::text END::"AiProvider_new");
ALTER TABLE "ApiKey" ALTER COLUMN "provider" TYPE "AiProvider_new" USING ("provider"::text::"AiProvider_new");
ALTER TYPE "AiProvider" RENAME TO "AiProvider_old";
ALTER TYPE "AiProvider_new" RENAME TO "AiProvider";
DROP TYPE "public"."AiProvider_old";
ALTER TABLE "Settings" ALTER COLUMN "defaultProvider" SET DEFAULT 'OPENROUTER';
COMMIT;
