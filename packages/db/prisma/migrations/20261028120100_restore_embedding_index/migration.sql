-- Prisma cannot express pgvector indexes, so `migrate diff` drops this one. Recreate it.
-- NOTE: when generating future migrations, delete any `DROP INDEX "Interaction_embedding_idx"` line.
CREATE INDEX IF NOT EXISTS "Interaction_embedding_idx" ON "Interaction" USING hnsw ("embedding" vector_cosine_ops);
