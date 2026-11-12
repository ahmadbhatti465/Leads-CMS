"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type Prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { publicMessage } from "@/lib/errors";
import { enrollLeads, haltLeadSequences, resumeEnrollment } from "@/lib/sequences/engine";
import { remapStepIndex } from "@/lib/sequences/remap";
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
    const oldSteps = id ? await tx.sequenceStep.findMany({ where: { sequenceId: seqId }, orderBy: { order: "asc" }, select: { id: true } }) : [];
    const oldIds = oldSteps.map((s) => s.id);
    // A step id from the browser only counts if it belongs to *this* sequence (and only once); anything
    // else becomes a new step, so a request can never edit another sequence's steps.
    const claimed = new Set<string>();
    const ownIds = steps.map((s) => (s.id && oldIds.includes(s.id) && !claimed.has(s.id) ? (claimed.add(s.id), s.id) : null));
    const keepIds = ownIds.filter((x): x is string => !!x);
    await tx.sequenceStep.deleteMany({ where: { sequenceId: seqId, id: { notIn: keepIds } } });
    // Two passes so reordering never collides with the (sequenceId, order) unique index.
    await tx.sequenceStep.updateMany({ where: { sequenceId: seqId }, data: { order: { increment: 1000 } } });
    const newIds: string[] = [];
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
      const stepId = ownIds[order];
      if (stepId) {
        await tx.sequenceStep.update({ where: { id: stepId }, data });
        newIds.push(stepId);
      } else {
        newIds.push((await tx.sequenceStep.create({ data: { ...data, sequenceId: seqId } })).id);
      }
    }
    if (oldIds.length) await remapEnrollments(tx, seqId, oldIds, newIds);
    return seqId;
  });

  revalidatePath("/sequences");
  revalidatePath(`/sequences/${sequenceId}`);
  return { ok: true, message: "Sequence saved", data: { id: sequenceId } };
}

/**
 * Leads already in the sequence keep their place by step (an index would shift when steps are deleted or
 * reordered). If the step they were on was deleted, its open task is skipped and the next one becomes due.
 */
async function remapEnrollments(tx: Prisma.TransactionClient, sequenceId: string, oldIds: string[], newIds: string[]) {
  const now = new Date();
  const enrollments = await tx.sequenceEnrollment.findMany({
    where: { sequenceId, status: { in: ["ACTIVE", "PAUSED"] } },
    select: { id: true, status: true, currentStep: true },
  });
  for (const e of enrollments) {
    const currentId = oldIds[e.currentStep];
    const currentDeleted = !!currentId && !newIds.includes(currentId);
    let wakeUp = false;
    if (currentDeleted) {
      const { count } = await tx.task.updateMany({
        where: { enrollmentId: e.id, status: { in: ["OPEN", "SNOOZED"] } },
        data: { status: "SKIPPED", completedAt: now },
      });
      wakeUp = count > 0 && e.status === "ACTIVE";
    }
    const next = remapStepIndex(oldIds, e.currentStep, newIds);
    if (next !== e.currentStep || wakeUp) {
      await tx.sequenceEnrollment.update({ where: { id: e.id }, data: { currentStep: next, ...(wakeUp ? { nextRunAt: now } : {}) } });
    }
  }
}

export async function deleteSequence(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.$transaction(async (tx) => {
    const enrollments = await tx.sequenceEnrollment.findMany({ where: { sequenceId: id, sequence: { userId } }, select: { id: true } });
    // Open steps are skipped; all tasks stay as history (Task.enrollment is SET NULL on delete).
    await tx.task.updateMany({
      where: { enrollmentId: { in: enrollments.map((e) => e.id) }, status: { in: ["OPEN", "SNOOZED"] } },
      data: { status: "SKIPPED", completedAt: new Date() },
    });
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
    return fail(publicMessage(err, "Couldn't enroll", "[sequences]"));
  }
}

export async function updateEnrollment(enrollmentId: string, action: "pause" | "resume" | "stop"): Promise<ActionResult> {
  const userId = await requireUserId();
  const e = await prisma.sequenceEnrollment.findFirst({ where: { id: enrollmentId, sequence: { userId } } });
  if (!e) return fail("Not found");
  if (action === "resume") {
    try {
      await resumeEnrollment(userId, enrollmentId);
    } catch (err) {
      return fail(publicMessage(err, "Couldn't resume", "[sequences]"));
    }
  } else {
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
