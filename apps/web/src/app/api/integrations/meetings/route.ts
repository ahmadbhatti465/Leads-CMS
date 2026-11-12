import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { emitSoon, leadSummary, transaction } from "@/lib/integrations";
import { integrationRoute } from "@/lib/integration-api";
import { addInteraction, advanceStageTo } from "@/lib/leads/service";
import { normalizeEmail } from "@/lib/leads/normalize";
import { rescoreLeads } from "@/lib/rescore";
import { haltLeadSequences } from "@/lib/sequences/engine";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    leadId: z.string().optional(),
    email: z.string().max(320).optional(),
    name: z.string().max(200).optional(),
    startsAt: z.string().datetime({ offset: true }),
    durationMin: z.coerce.number().int().min(5).max(480).default(30),
    location: z.string().max(500).optional(),
    notes: z.string().max(5000).optional(),
    createLeadIfMissing: z.boolean().default(true),
  })
  .refine((v) => v.leadId || v.email, { message: "Pass leadId or email" });

/**
 * POST /api/integrations/meetings — log a booked meeting (e.g. from a Cal.com/Calendly webhook).
 * Moves the lead to Call Booked, pauses their sequences, and you get a reminder 30 min before.
 * If no lead has that email, one is created (turn off with createLeadIfMissing: false).
 */
export const POST = integrationRoute(schema, async ({ userId, body }) => {
  const email = body.email ? normalizeEmail(body.email).value : null;
  let lead = await prisma.lead.findFirst({
    where: { userId, deletedAt: null, ...(body.leadId ? { id: body.leadId } : { email: email ?? "__none__" }) },
  });
  if (!lead && email && body.createLeadIfMissing) {
    const stage = await prisma.pipelineStage.findFirst({ where: { userId }, orderBy: { order: "asc" } });
    lead = await prisma.lead.create({
      data: { userId, name: body.name || email.split("@")[0], email, source: "Booking", stageId: stage?.id ?? null, customValues: {} },
    });
    emitSoon(userId, "lead.created", { lead: leadSummary(lead), source: "Booking" });
  }
  if (!lead) return NextResponse.json({ error: "No lead with that id/email" }, { status: 404 });

  const startsAt = new Date(body.startsAt);
  const existing = await prisma.meeting.findFirst({ where: { leadId: lead.id, startsAt }, select: { id: true } });
  if (existing) return NextResponse.json({ leadId: lead.id, meetingId: existing.id, duplicate: true });

  const meeting = await transaction(async (tx) => {
    const m = await tx.meeting.create({
      data: { leadId: lead.id, startsAt, durationMin: body.durationMin, location: body.location ?? null, notes: body.notes ?? null },
    });
    await addInteraction(tx, lead.id, {
      type: "MEETING",
      direction: "NONE",
      outcome: "Meeting booked",
      body: body.notes ?? null,
      url: body.location ?? null,
      meta: { startsAt: startsAt.toISOString(), source: "integration" },
    });
    await advanceStageTo(tx, userId, lead.id, "call_booked");
    await haltLeadSequences(tx, lead.id, "pause", "Meeting booked");
    return m;
  });
  emitSoon(userId, "meeting.created", { lead: leadSummary(lead), leadId: lead.id, meetingId: meeting.id, startsAt: startsAt.toISOString(), location: body.location ?? null });
  await rescoreLeads({ leadIds: [lead.id] });
  return NextResponse.json({ leadId: lead.id, meetingId: meeting.id, duplicate: false });
});
