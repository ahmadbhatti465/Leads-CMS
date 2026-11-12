import "server-only";
import { randomUUID } from "node:crypto";
import { prisma, type Prisma } from "@leadflow/db";
import { decryptSecret } from "@/lib/crypto";
import { PublicError } from "@/lib/errors";
import { signPayload } from "@/lib/integrations";
import { automation, webhookPath, type AutomationId } from "./definitions";

export type AutomationState = { settings?: Record<string, unknown>; lastRunAt?: string };

/** Where the web app reaches n8n: http://n8n:5678 inside Docker, http://localhost:5678 with npm run dev. */
export function n8nBaseUrl() {
  return (process.env.N8N_URL || "http://localhost:5678").replace(/\/+$/, "");
}

/** The signed request body: compact JSON, so n8n can re-serialise its parsed copy and check the HMAC. */
export function runRequestBody(id: AutomationId, settings: Record<string, unknown>, now = new Date()) {
  return JSON.stringify({ id: randomUUID(), automation: id, sentAt: now.toISOString(), settings });
}

/**
 * Starts a lead finder in n8n. The request is signed with the same secret as LeadFlow's webhook events,
 * and n8n answers as soon as it has accepted the run; the leads arrive later through /api/integrations/leads.
 */
export async function runAutomation(userId: string, id: AutomationId, input: unknown) {
  const def = automation(id);
  if (!def) throw new PublicError("Unknown automation");
  const parsed = def.schema.safeParse(input);
  if (!parsed.success) throw new PublicError(parsed.error.issues[0]?.message ?? "Check the settings");
  const settings = parsed.data as Record<string, unknown>;

  const s = await prisma.settings.findUnique({ where: { userId }, select: { webhookSecretEnc: true, automations: true } });
  if (!s?.webhookSecretEnc) {
    throw new PublicError("Create the webhook signing secret in Settings → Integrations first: n8n uses it to check that a run really came from LeadFlow.");
  }
  let secret: string;
  try {
    secret = decryptSecret(s.webhookSecretEnc);
  } catch {
    throw new PublicError("The webhook signing secret can't be read (ENCRYPTION_KEY changed). Rotate it in Settings → Integrations and update n8n.");
  }

  const body = runRequestBody(id, settings);
  const url = `${n8nBaseUrl()}/webhook/${webhookPath(id)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "LeadFlow-Automations/1", "X-LeadFlow-Signature": signPayload(secret, body) },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new PublicError(`Couldn't reach n8n at ${n8nBaseUrl()}. Is it running? (docker compose up -d n8n)`);
  }
  if (res.status === 404) {
    throw new PublicError(`n8n has no active “${def.title}” workflow. Import the workflows from integrations/n8n again and activate workflow ${def.workflow}.`);
  }
  if (!res.ok) throw new PublicError(`n8n answered ${res.status}. Check the workflow's executions in n8n.`);

  // Remember the values for next time, and when it ran (to count the leads that came in since).
  const all = (s.automations ?? {}) as Record<string, AutomationState>;
  const lastRunAt = new Date().toISOString();
  await prisma.settings.update({
    where: { userId },
    data: { automations: { ...all, [id]: { settings, lastRunAt } } as Prisma.InputJsonValue },
  });
  return { title: def.title, tag: def.tag, lastRunAt };
}
