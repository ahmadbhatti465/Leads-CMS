import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { AgentsError } from "@/lib/ai/agents-client";
import { classifyAndApply } from "@/lib/ai/followup";
import { emitSoon, leadSummary, transaction } from "@/lib/integrations";
import { integrationRoute } from "@/lib/integration-api";
import { addInteraction, advanceStageTo } from "@/lib/leads/service";
import { normalizeEmail } from "@/lib/leads/normalize";
import { rescoreLeads } from "@/lib/rescore";
import { haltLeadSequences } from "@/lib/sequences/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const schema = z
  .object({
    leadId: z.string().optional(),
    fromEmail: z.string().max(320).optional(),
    subject: z.string().max(500).optional(),
    body: z.string().trim().min(1, "body is required").max(20_000),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    classify: z.boolean().default(true),
    platform: z.string().max(40).default("email"),
  })
  .refine((v) => v.leadId || v.fromEmail, { message: "Pass leadId or fromEmail" });

/**
 * POST /api/integrations/replies — log a reply from a lead (e.g. read from your inbox by n8n).
 * Pauses their sequences immediately; then (if you have an AI key) classifies it and applies the
 * usual rules (stage change, reminder, do-not-contact, suggested answer on Today).
 * Duplicate messages (same text within 30 days) are ignored, so re-running a workflow is safe.
 */
export const POST = integrationRoute(schema, async ({ userId, body }) => {
  const email = body.fromEmail ? normalizeEmail(body.fromEmail).value : null;
  const lead = await prisma.lead.findFirst({
    where: { userId, deletedAt: null, ...(body.leadId ? { id: body.leadId } : { email: email ?? "__none__" }) },
  });
  if (!lead) return NextResponse.json({ matched: false, reason: "No lead with that id/email" }, { status: 404 });

  const since = new Date(Date.now() - 30 * 86_400_000);
  const duplicate = await prisma.interaction.findFirst({
    where: { leadId: lead.id, direction: "IN", body: body.body, occurredAt: { gte: since } },
    select: { id: true },
  });
  if (duplicate) return NextResponse.json({ matched: true, duplicate: true, leadId: lead.id, interactionId: duplicate.id });

  const interaction = await transaction(async (tx) => {
    const row = await addInteraction(tx, lead.id, {
      type: body.platform === "email" ? "EMAIL" : "DM",
      direction: "IN",
      platform: body.platform,
      subject: body.subject ?? null,
      body: body.body,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : new Date(),
    });
    await advanceStageTo(tx, userId, lead.id, "replied");
    await haltLeadSequences(tx, lead.id, "pause", "Lead replied");
    return row;
  });
  emitSoon(userId, "reply.received", { lead: leadSummary(lead), interactionId: interaction.id, subject: body.subject ?? null, body: body.body });

  let classification: unknown = null;
  let classifyError: string | null = null;
  if (body.classify) {
    try {
      classification = await classifyAndApply(userId, interaction.id);
    } catch (err) {
      classifyError = err instanceof AgentsError ? err.message : "Classification failed";
    }
  }
  await rescoreLeads({ leadIds: [lead.id] });
  return NextResponse.json({ matched: true, duplicate: false, leadId: lead.id, interactionId: interaction.id, classification, classifyError });
});
