/**
 * Fixed-window failure counter (in memory). Enough for the single web process LeadFlow runs as;
 * a restart resets it, which is fine for slowing down password guessing.
 */
export class FailureLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True while `key` has used up its failures for the current window. */
  blocked(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    if (!h) return false;
    if (h.resetAt <= now) {
      this.hits.delete(key);
      return false;
    }
    return h.count >= this.max;
  }

  fail(key: string, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.resetAt <= now) this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    else h.count++;
    if (this.hits.size > 10_000) this.prune(now);
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private prune(now: number) {
    for (const [k, h] of this.hits) if (h.resetAt <= now) this.hits.delete(k);
  }
}

/**
 * Client IP behind a reverse proxy. Each proxy appends the address it received the request from to
 * X-Forwarded-For, so only the last TRUSTED_PROXY_HOPS entries (default 1: Caddy) are trustworthy;
 * anything further left was sent by the client and can be forged.
 */
export function clientIp(headers: Headers | undefined, hops = trustedHops()): string {
  const chain = (headers?.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (chain.length) return chain[Math.max(0, chain.length - hops)];
  return headers?.get("x-real-ip")?.trim() || "unknown";
}

function trustedHops() {
  const n = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}
