"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { generateToken, signPayload, WEBHOOK_EVENTS } from "@/lib/integrations";
import { getSettings, requireUserId } from "@/lib/session";

/** Creates (or replaces) the API token. The plain token is returned once and never stored. */
export async function createApiToken(): Promise<ActionResult<{ token: string }>> {
  const userId = await requireUserId();
  await getSettings(userId);
  const { token, hash, last4 } = generateToken();
  await prisma.settings.update({
    where: { userId },
    data: { integrationTokenHash: hash, integrationTokenLast4: last4, integrationTokenUsedAt: null },
  });
  revalidatePath("/settings/integrations");
  return { ok: true, message: "New token created — copy it now, it won't be shown again", data: { token } };
}

export async function revokeApiToken(): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.settings.update({
    where: { userId },
    data: { integrationTokenHash: null, integrationTokenLast4: null, integrationTokenUsedAt: null },
  });
  revalidatePath("/settings/integrations");
  return { ok: true, message: "Token revoked — integrations using it will stop working" };
}

const webhookSchema = z.object({
  url: z.union([z.literal(""), z.url("Enter a full URL, e.g. http://localhost:5678/webhook/leadflow")]),
  events: z.array(z.enum(Object.keys(WEBHOOK_EVENTS) as [string, ...string[]])),
});

export async function saveWebhook(input: z.input<typeof webhookSchema>): Promise<ActionResult<{ secret?: string }>> {
  const userId = await requireUserId();
  const parsed = webhookSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const settings = await getSettings(userId);
  // Create a signing secret the first time a webhook URL is saved.
  let secret: string | undefined;
  const data: { webhookUrl: string | null; webhookEvents: string[]; webhookSecretEnc?: string } = {
    webhookUrl: parsed.data.url || null,
    webhookEvents: parsed.data.events,
  };
  if (parsed.data.url && !settings.webhookSecretEnc) {
    secret = randomBytes(24).toString("hex");
    data.webhookSecretEnc = encryptSecret(secret);
  }
  await prisma.settings.update({ where: { userId }, data });
  revalidatePath("/settings/integrations");
  return { ok: true, message: "Webhook saved", data: { secret } };
}

export async function rotateWebhookSecret(): Promise<ActionResult<{ secret: string }>> {
  const userId = await requireUserId();
  const secret = randomBytes(24).toString("hex");
  await prisma.settings.update({ where: { userId }, data: { webhookSecretEnc: encryptSecret(secret) } });
  revalidatePath("/settings/integrations");
  return { ok: true, message: "New signing secret created — update it in n8n", data: { secret } };
}

/** Sends a sample event to the webhook URL so you can see the payload in n8n. */
export async function sendTestWebhook(): Promise<ActionResult> {
  const userId = await requireUserId();
  const s = await getSettings(userId);
  if (!s.webhookUrl) return fail("Save a webhook URL first");
  const body = JSON.stringify({
    event: "test",
    sentAt: new Date().toISOString(),
    data: { message: "Hello from LeadFlow 👋 — your webhook works.", events: s.webhookEvents },
  });
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-LeadFlow-Event": "test" };
  if (s.webhookSecretEnc) headers["X-LeadFlow-Signature"] = signPayload(decryptSecret(s.webhookSecretEnc), body);
  try {
    const res = await fetch(s.webhookUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      const hint = res.status === 404 ? " In n8n, open the workflow and click “Listen for test event” (test URL) or activate it (production URL)." : "";
      return fail(`The webhook answered ${res.status}.${hint}`);
    }
    return { ok: true, message: `Test event delivered (${res.status})` };
  } catch {
    return fail("Couldn't reach the webhook URL. Is n8n running? (docker compose up -d n8n)");
  }
}
