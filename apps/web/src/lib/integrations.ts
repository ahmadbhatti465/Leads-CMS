/**
 * Integrations for automation tools like n8n:
 *  - an API token (Bearer) for calling /api/integrations/*
 *  - outgoing webhooks, signed with HMAC-SHA256, when things happen in LeadFlow.
 * Plain module (no Next.js APIs) so the worker can emit events too.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma, type Prisma } from "@leadflow/db";
import { decryptSecret } from "@/lib/crypto";

export const WEBHOOK_EVENTS = {
  "lead.created": "A lead was added (manually, by import, or through the API)",
  "lead.stage_changed": "A lead moved to another pipeline stage",
  "lead.won": "A lead moved to a Won stage",
  "reply.received": "You pasted (or n8n imported) a reply from a lead",
  "reply.classified": "AI classified a reply (interested, not now, unsubscribe…)",
  "task.due": "Follow-up tasks became due",
  "meeting.created": "A meeting was logged",
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;

const TOKEN_PREFIX = "lf_";

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates a new random API token. Only its hash is stored; the token is shown to the user once. */
export function generateToken() {
  const token = TOKEN_PREFIX + randomBytes(24).toString("base64url");
  return { token, hash: hashToken(token), last4: token.slice(-4) };
}

/** Resolves "Authorization: Bearer lf_…" to a user id, or null. */
export async function userIdFromToken(authHeader: string | null): Promise<string | null> {
  const token = authHeader?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token?.startsWith(TOKEN_PREFIX)) return null;
  const hash = hashToken(token);
  const settings = await prisma.settings.findUnique({ where: { integrationTokenHash: hash }, select: { userId: true, integrationTokenHash: true } });
  if (!settings?.integrationTokenHash) return null;
  // Constant-time compare (the unique lookup already matched; this guards against timing on the hash).
  if (!timingSafeEqual(Buffer.from(settings.integrationTokenHash), Buffer.from(hash))) return null;
  prisma.settings.update({ where: { userId: settings.userId }, data: { integrationTokenUsedAt: new Date() } }).catch(() => {});
  return settings.userId;
}

export function signPayload(secret: string, body: string) {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

// Retry schedule after a failed attempt (minutes): 1, 5, 30, 2 h, 6 h → 6 attempts over ~8.5 hours.
const RETRY_DELAYS_MIN = [1, 5, 30, 120, 360];
const FAILED_KEEP_MS = 7 * 86_400_000;
const RETRY_PASS_MS = 30_000;

/** When to try again after `attempts` failed attempts, or null when it's time to give up. */
export function nextRetryAt(attempts: number, now = new Date()): Date | null {
  const minutes = RETRY_DELAYS_MIN[attempts - 1];
  return minutes == null ? null : new Date(now.getTime() + minutes * 60_000);
}

/** The JSON body of one attempt. `id` stays the same across retries so receivers can drop duplicates. */
export function webhookBody(d: { id: string; event: string; data: unknown }, attempt: number, now = new Date()) {
  return JSON.stringify({ id: d.id, event: d.event, sentAt: now.toISOString(), attempt, data: d.data });
}

type Delivery = { id: string; userId: string; event: string; data: Prisma.JsonValue; attempts: number };
type DeliveryResult = { ok: boolean; status?: number; error?: string };

/**
 * Sends a webhook to the user's configured URL if they subscribed to this event. The event is stored
 * first (outbox) and sent right away; if n8n is down or answers with an error, the worker retries it
 * (see retryWebhooks). Never throws.
 */
export async function emitEvent(userId: string, event: WebhookEvent, data: Record<string, unknown>): Promise<DeliveryResult> {
  try {
    const s = await prisma.settings.findUnique({ where: { userId }, select: { webhookUrl: true, webhookEvents: true } });
    if (!s?.webhookUrl || !s.webhookEvents.includes(event)) return { ok: false, error: "not subscribed" };
    // nextAttemptAt in the future: the worker leaves it alone while this first attempt is in flight.
    const delivery = await prisma.webhookDelivery.create({
      data: { userId, event, data: data as Prisma.InputJsonValue, nextAttemptAt: new Date(Date.now() + 60_000) },
    });
    return await deliver(delivery);
  } catch (err) {
    console.error(`[webhook] ${event} failed`, err instanceof Error ? err.message : err);
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
}

/** One delivery attempt, signed with the current secret. Success deletes the row; failure schedules a retry. */
async function deliver(d: Delivery): Promise<DeliveryResult> {
  const s = await prisma.settings.findUnique({ where: { userId: d.userId }, select: { webhookUrl: true, webhookSecretEnc: true } });
  if (!s?.webhookUrl) {
    // The webhook was removed in the meantime: nothing to deliver to.
    await prisma.webhookDelivery.delete({ where: { id: d.id } }).catch(() => {});
    return { ok: false, error: "no webhook URL" };
  }
  const attempt = d.attempts + 1;
  const body = webhookBody(d, attempt);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "LeadFlow-Webhooks/1",
    "X-LeadFlow-Event": d.event,
    "X-LeadFlow-Delivery": d.id,
  };

  // Signing is inside the try too: a secret that no longer decrypts (ENCRYPTION_KEY changed) counts as a
  // failed attempt, so the row runs out of retries instead of throwing out of the retry pass forever.
  let result: DeliveryResult;
  try {
    if (s.webhookSecretEnc) headers["X-LeadFlow-Signature"] = signPayload(decryptSecret(s.webhookSecretEnc), body);
    const res = await fetch(s.webhookUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    result = res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : "failed" };
  }

  if (result.ok) {
    await prisma.webhookDelivery.delete({ where: { id: d.id } }).catch(() => {});
  } else {
    const next = nextRetryAt(attempt);
    console.error(`[webhook] ${d.event} attempt ${attempt} failed: ${result.error}${next ? "" : " — giving up"}`);
    await prisma.webhookDelivery
      .update({
        where: { id: d.id },
        data: { attempts: attempt, lastError: (result.error ?? "failed").slice(0, 500), status: next ? "PENDING" : "FAILED", nextAttemptAt: next ?? new Date() },
      })
      .catch(() => {});
  }
  return result;
}

/** Worker (every minute): retries due webhook deliveries and forgets failures older than a week. */
export async function retryWebhooks(now = new Date()) {
  await prisma.webhookDelivery.deleteMany({ where: { status: "FAILED", updatedAt: { lt: new Date(now.getTime() - FAILED_KEEP_MS) } } });
  const due = await prisma.webhookDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: "asc" },
    take: 50,
  });
  let sent = 0;
  // This runs inside the worker's minute tick (reminders, digests): an n8n that accepts connections but
  // never answers would cost 10 s per row. So once a user's endpoint fails, their other rows wait for the
  // next tick (still due, untouched), and the whole pass stops after RETRY_PASS_MS.
  const down = new Set<string>();
  const started = Date.now();
  for (const d of due) {
    if (Date.now() - started > RETRY_PASS_MS) break;
    if (down.has(d.userId)) continue;
    // Claim the row first so an overlapping run can't send the same attempt twice.
    const { count } = await prisma.webhookDelivery.updateMany({
      where: { id: d.id, status: "PENDING", nextAttemptAt: d.nextAttemptAt },
      data: { nextAttemptAt: new Date(now.getTime() + 10 * 60_000) },
    });
    if (!count) continue;
    const ok = await deliver(d).then((r) => r.ok, (err) => (console.error("[webhook] retry", err), false));
    if (ok) sent++;
    else down.add(d.userId);
  }
  return { due: due.length, sent };
}

type PendingEvent = [userId: string, event: WebhookEvent, data: Record<string, unknown>];
const pendingEvents = new AsyncLocalStorage<PendingEvent[]>();

/**
 * Runs `work` and sends the webhook events it raised only after it succeeds. Inside a database
 * transaction this means after the commit, so n8n never hears about a change that was rolled back.
 */
export async function withDeferredEvents<T>(work: () => Promise<T>, send: (...e: PendingEvent) => unknown = emitEvent): Promise<T> {
  const queue: PendingEvent[] = [];
  const result = await pendingEvents.run(queue, work);
  for (const e of queue) void send(...e);
  return result;
}

/** prisma.$transaction(fn) that holds back webhook events until the commit. */
export function transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: { timeout?: number }) {
  return withDeferredEvents(() => prisma.$transaction(fn, options));
}

/** Non-blocking variant for use inside user actions (deferred while inside `transaction`). */
export function emitSoon(userId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const queue = pendingEvents.getStore();
  if (queue) queue.push([userId, event, data]);
  else void emitEvent(userId, event, data);
}

/** Compact lead shape used in webhook payloads and API responses. */
export function leadSummary(l: {
  id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  niche: string | null;
  city: string | null;
  country: string | null;
  score?: number;
}) {
  const base = process.env.APP_URL?.replace(/\/$/, "") ?? "";
  return {
    id: l.id,
    name: l.name,
    company: l.company,
    email: l.email,
    phone: l.phone,
    website: l.website,
    niche: l.niche,
    city: l.city,
    country: l.country,
    score: l.score,
    url: `${base}/leads/${l.id}`,
  };
}
