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

/**
 * Sends a webhook to the user's configured URL if they subscribed to this event.
 * Fire-and-forget: never throws and never blocks the action that triggered it for long.
 */
export async function emitEvent(userId: string, event: WebhookEvent, data: Record<string, unknown>): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const s = await prisma.settings.findUnique({
      where: { userId },
      select: { webhookUrl: true, webhookSecretEnc: true, webhookEvents: true },
    });
    if (!s?.webhookUrl || !s.webhookEvents.includes(event)) return { ok: false, error: "not subscribed" };
    const body = JSON.stringify({ event, sentAt: new Date().toISOString(), data });
    const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "LeadFlow-Webhooks/1", "X-LeadFlow-Event": event };
    if (s.webhookSecretEnc) headers["X-LeadFlow-Signature"] = signPayload(decryptSecret(s.webhookSecretEnc), body);
    const res = await fetch(s.webhookUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    console.error(`[webhook] ${event} failed`, err instanceof Error ? err.message : err);
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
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
