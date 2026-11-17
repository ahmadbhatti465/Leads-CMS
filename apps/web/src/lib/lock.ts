import { Prisma, prisma } from "@leadflow/db";

/**
 * Inside a transaction: writes the lock document for `key`. Another transaction writing the same key
 * at the same time gets a MongoDB write conflict and is retried by lockedTransaction, so the code
 * after takeLock runs for one transaction at a time.
 */
export async function takeLock(tx: Prisma.TransactionClient, key: string) {
  await tx.lock.upsert({ where: { id: key }, create: { id: key }, update: { updatedAt: new Date() } });
}

/** A lock collision: a write conflict (P2034), or two first-ever upserts of the same lock document. */
export function isLockConflict(err: unknown) {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return err.code === "P2034" || (err.code === "P2002" && String(err.meta?.target ?? "").includes("_id"));
}

/** prisma.$transaction(fn) that retries (with a short random back-off) when it loses a lock. */
export async function lockedTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, tries = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn);
    } catch (err) {
      if (attempt >= tries || !isLockConflict(err)) throw err;
      await new Promise((r) => setTimeout(r, 50 * attempt + Math.random() * 50));
    }
  }
}
