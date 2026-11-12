import "server-only";
import type { Prisma, ScriptKind } from "@leadflow/db";

/**
 * Next version number for a lead's script of this kind. Takes a per-lead transaction lock first, so two
 * saves at the same moment (two tabs, AI run + manual edit) can't both get the same number. A unique
 * index can't do this: `sequence` is NULL for most scripts and Postgres treats NULLs as distinct.
 * Must be called inside a transaction.
 */
export async function nextScriptVersion(tx: Prisma.TransactionClient, leadId: string, kind: ScriptKind, sequence: number | null) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`script-version:${leadId}`}))`;
  const latest = await tx.script.findFirst({
    where: { leadId, kind, sequence },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  return (latest?.version ?? 0) + 1;
}
