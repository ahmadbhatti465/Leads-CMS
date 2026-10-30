/** Pure parts of fast triage (see triage.ts), kept separate so they can be unit-tested. */

export const TRIAGE_BATCH = 20;
export const TRIAGE_CONCURRENCY = 4;

export type DeepCheck = { score: number; minScore: number; hasFullAudit: boolean };

/** Full audit only for leads that earned it, once. minScore 0 turns it off. */
export function shouldDeepAudit({ score, minScore, hasFullAudit }: DeepCheck) {
  return minScore > 0 && score >= minScore && !hasFullAudit;
}

/** Runs `fn` over `items` with at most `limit` in flight. Never rejects; returns per-item results. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i]) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}
