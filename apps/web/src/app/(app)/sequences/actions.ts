"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { enrollLeads, haltLeadSequences, resumeEnrollment } from "@/lib/sequences/engine";
import { requireUserId } from "@/lib/session";

const stepSchema = z.object({
  id: z.string().optional(),
  dayOffset: z.coerce.number().int().min(0, "Days can't be negative").max(365),
  channel: z.enum(["EMAIL", "CALL", "LOOM", "DM"]),
  mode: z.enum(["TEMPLATE", "AI"]),
  templateId: z.string().nullable(),
  templateBId: z.string().nullable(),
  instruction: z.string().trim().max(500).nullable(),
});

const sequenceSchema = z
  .object({
    name: z.string().trim().min(1, "Name the sequence").max(120),
    description: z.string().trim().max(500),
    isActive: z.boolean(),
    steps: z.array(stepSchema).min(1, "Add at least one step").max(20),
  })
  .refine((s) => s.steps.every((st, i) => i === 0 || st.dayOffset >= s.steps[i - 1].dayOffset), {
    message: "Each step's day must be the same as or later than the previous step",
    path: ["steps"],
  });
export type SequenceInput = z.input<typeof sequenceSchema>;

export async function saveSequence(id: string | null, input: SequenceInput): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  const parsed = sequenceSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { steps, ...meta } = parsed.data;

  const templateIds = steps.flatMap((s) => [s.templateId, s.templateBId]).filter(Boolean) as string[];
  const owned = await prisma.template.count({ where: { userId, id: { in: templateIds } } });
  if (owned !== new Set(templateIds).size) return fail("Unknown template");
  const missingTemplate = steps.findIndex((s) => s.mode === "TEMPLATE" && !s.templateId && (s.channel === "EMAIL" || s.channel === "DM"));
  if (missingTemplate >= 0) return fail(`Step ${missingTemplate + 1}: pick a template or switch it to AI`);

  const sequenceId = await prisma.$transaction(async (tx) => {
    let seqId = id;
    if (seqId) {
      const { count } = await tx.sequence.updateMany({ where: { id: seqId, userId }, data: meta });
      if (!count) throw new Error("Sequence not found");
    } else {
      seqId = (await tx.sequence.create({ data: { ...meta, userId } })).id;
    }
    const keepIds = steps.map((s) => s.id).filter(Boolean) as string[];
    await tx.sequenceStep.deleteMany({ where: { sequenceId: seqId, id: { notIn: keepIds } } });
    // Two passes so reordering never collides with the (sequenceId, order) unique index.
    await tx.sequenceStep.updateMany({ where: { sequenceId: seqId }, data: { order: { increment: 1000 } } });
    for (const [order, s] of steps.entries()) {
      const data = {
        order,
        dayOffset: s.dayOffset,
        channel: s.channel,
        mode: s.mode,
        templateId: s.mode === "TEMPLATE" ? s.templateId : null,
        templateBId: s.mode === "TEMPLATE" ? s.templateBId : null,
        instruction: s.instruction || null,
      };
      if (s.id && keepIds.includes(s.id)) await tx.sequenceStep.update({ where: { id: s.id }, data });
      else await tx.sequenceStep.create({ data: { ...data, sequenceId: seqId } });
    }
    return seqId;
  });

  revalidatePath("/sequences");
  revalidatePath(`/sequences/${sequenceId}`);
  return { ok: true, message: "Sequence saved", data: { id: sequenceId } };
}

export async function deleteSequence(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.$transaction(async (tx) => {
    const enrollments = await tx.sequenceEnrollment.findMany({ where: { sequenceId: id, sequence: { userId } }, select: { id: true } });
    await tx.task.updateMany({ where: { enrollmentId: { in: enrollments.map((e) => e.id) }, status: { in: ["OPEN", "SNOOZED"] } }, data: { status: "SKIPPED" } });
    await tx.sequence.deleteMany({ where: { id, userId } });
  });
  revalidatePath("/sequences");
  revalidatePath("/");
  return { ok: true, message: "Sequence deleted" };
}

export async function enrollInSequence(sequenceId: string, leadIds: string[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const ids = z.array(z.string()).min(1).max(5000).safeParse(leadIds);
  if (!ids.success) return fail("Pick at least one lead");
  try {
    const { enrolled, skipped } = await enrollLeads(userId, sequenceId, ids.data);
    revalidatePath("/sequences");
    revalidatePath(`/sequences/${sequenceId}`);
    revalidatePath("/leads");
    revalidatePath("/");
    for (const id of ids.data.slice(0, 1)) revalidatePath(`/leads/${id}`);
    return {
      ok: true,
      message: `Added ${enrolled} lead${enrolled === 1 ? "" : "s"}${skipped ? ` · skipped ${skipped} (already in it or do-not-contact)` : ""}. The first step shows up on Today when it's due.`,
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Couldn't enroll");
  }
}

export async function updateEnrollment(enrollmentId: string, action: "pause" | "resume" | "stop"): Promise<ActionResult> {
  const userId = await requireUserId();
  const e = await prisma.sequenceEnrollment.findFirst({ where: { id: enrollmentId, sequence: { userId } } });
  if (!e) return fail("Not found");
  if (action === "resume") await resumeEnrollment(userId, enrollmentId);
  else {
    await prisma.$transaction(async (tx) => {
      if (e.status === "ACTIVE") await haltLeadSequences(tx, e.leadId, action, action === "stop" ? "Stopped manually" : "Paused manually", e.id);
      else if (action === "stop") await tx.sequenceEnrollment.update({ where: { id: e.id }, data: { status: "STOPPED", nextRunAt: null } });
    });
  }
  revalidatePath(`/sequences/${e.sequenceId}`);
  revalidatePath(`/leads/${e.leadId}`);
  revalidatePath("/");
  return { ok: true, message: { pause: "Paused", resume: "Resumed", stop: "Stopped" }[action] };
}
