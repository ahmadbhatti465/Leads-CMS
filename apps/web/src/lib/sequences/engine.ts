import "server-only";
import { prisma, type Prisma, type TaskType } from "@leadflow/db";
import { PublicError } from "@/lib/errors";
import { loadSettings } from "@/lib/settings";
import { fillTemplate, valuesForLead } from "@/lib/templates";
import { addDays, pickVariant, stepDueAt, type WorkHours } from "./schedule";

type Tx = Prisma.TransactionClient;

const CHANNEL_TASK: Record<string, TaskType> = { EMAIL: "EMAIL", CALL: "CALL", LOOM: "LOOM", DM: "DM" };
const CHANNEL_VERB: Record<string, string> = { EMAIL: "Send email", CALL: "Call", LOOM: "Record & send Loom", DM: "Send DM" };

export type TaskDraft = {
  subject?: string | null;
  body?: string | null;
  action?: string;
  reason?: string;
  source: "template" | "ai" | "reply" | "none";
  aiPending?: boolean;
  aiError?: string;
  missing?: string[];
};

function workHours(s: { timezone: string; workStartHour: number; workEndHour: number; workDays: number[] }): WorkHours {
  return { timezone: s.timezone, workStartHour: s.workStartHour, workEndHour: s.workEndHour, workDays: s.workDays };
}

/** Enrolls leads in a sequence. Skips leads already active in it and leads on the do-not-contact list. */
export async function enrollLeads(userId: string, sequenceId: string, leadIds: string[]) {
  const [sequence, settings] = await Promise.all([
    prisma.sequence.findFirst({ where: { id: sequenceId, userId }, include: { steps: { orderBy: { order: "asc" } } } }),
    loadSettings(userId),
  ]);
  if (!sequence) throw new PublicError("Sequence not found");
  if (!sequence.steps.length) throw new PublicError("This sequence has no steps yet");

  const leads = await prisma.lead.findMany({
    where: { id: { in: leadIds }, userId, deletedAt: null },
    select: { id: true, email: true, phone: true, websiteDomain: true },
  });
  const dnc = await doNotContactMatches(userId, leads);
  const now = new Date();
  const due = stepDueAt(now, sequence.steps[0].dayOffset, workHours(settings));
  let enrolled = 0;
  let skipped = 0;

  for (const lead of leads) {
    if (dnc.has(lead.id)) {
      skipped++;
      continue;
    }
    const existing = await prisma.sequenceEnrollment.findUnique({ where: { leadId_sequenceId: { leadId: lead.id, sequenceId } } });
    if (existing && (existing.status === "ACTIVE" || existing.status === "PAUSED")) {
      skipped++;
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const data = { status: "ACTIVE" as const, currentStep: 0, startedAt: now, nextRunAt: due, pausedReason: null };
      if (existing) await tx.sequenceEnrollment.update({ where: { id: existing.id }, data });
      else await tx.sequenceEnrollment.create({ data: { leadId: lead.id, sequenceId, ...data } });
      await tx.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: due } });
      await tx.interaction.create({
        data: { leadId: lead.id, type: "NOTE", direction: "NONE", outcome: `Added to sequence “${sequence.name}”` },
      });
    });
    enrolled++;
  }
  return { enrolled, skipped: skipped + (leadIds.length - leads.length) };
}

/**
 * Creates tasks for every enrollment whose next step is due. Template steps get their draft
 * immediately (free); AI steps are returned so the caller can queue an AI draft.
 */
export async function createDueTasks(now = new Date()): Promise<{ created: { taskId: string; userId: string; ai: boolean }[] }> {
  const due = await prisma.sequenceEnrollment.findMany({
    where: { status: "ACTIVE", nextRunAt: { lte: now }, lead: { deletedAt: null }, sequence: { isActive: true } },
    include: {
      sequence: { include: { steps: { orderBy: { order: "asc" } } } },
      lead: true,
      tasks: { where: { status: { in: ["OPEN", "SNOOZED"] } }, select: { id: true } },
    },
    orderBy: { nextRunAt: "asc" },
    take: 200,
  });

  const created: { taskId: string; userId: string; ai: boolean }[] = [];
  for (const e of due) {
    if (e.tasks.length) continue; // a step is already waiting on the user
    // One enrollment failing (e.g. its step deleted mid-tick) must not hold up the rest of the batch.
    try {
      const task = await createStepTask(e, now);
      if (task) created.push(task);
    } catch (err) {
      console.error(`[sequences] enrollment ${e.id}:`, err);
    }
  }
  return { created };
}

type DueEnrollment = Prisma.SequenceEnrollmentGetPayload<{
  include: { sequence: { include: { steps: true } }; lead: true; tasks: { select: { id: true } } };
}>;

async function createStepTask(e: DueEnrollment, now: Date) {
  const step = e.sequence.steps[e.currentStep];
  const userId = e.sequence.userId;
  if (!step) {
    await prisma.$transaction([
      prisma.sequenceEnrollment.updateMany({ where: { id: e.id, status: "ACTIVE" }, data: { status: "COMPLETED", nextRunAt: null } }),
      prisma.lead.update({ where: { id: e.leadId }, data: { nextFollowUpAt: null } }),
    ]);
    return null;
  }

  const variant = pickVariant(e.id, step.id, !!step.templateBId);
  const templateId = variant === "B" ? step.templateBId : step.templateId;
  let draft: TaskDraft = { source: "none" };

  if (step.mode === "TEMPLATE" && templateId) {
    const [template, settings, audit] = await Promise.all([
      prisma.template.findFirst({ where: { id: templateId, userId } }),
      loadSettings(userId),
      prisma.audit.findFirst({ where: { leadId: e.leadId, status: "DONE" }, orderBy: { createdAt: "desc" }, select: { hook: true } }),
    ]);
    if (template) {
      const values = valuesForLead(e.lead, settings, audit?.hook);
      const body = fillTemplate(template.body, values);
      const subject = template.subject ? fillTemplate(template.subject, values) : null;
      draft = { source: "template", subject: subject?.text ?? null, body: body.text, missing: [...new Set([...body.missing, ...(subject?.missing ?? [])])] };
    }
  } else if (step.mode === "AI") {
    draft = { source: "ai", aiPending: true };
  }

  return prisma.$transaction(async (tx) => {
    // Claim the enrollment first: a second tick (or worker) that read the same row, or a pause that
    // happened since, finds nothing to claim and creates no task.
    const claimed = await tx.sequenceEnrollment.updateMany({
      where: { id: e.id, status: "ACTIVE", currentStep: e.currentStep, nextRunAt: e.nextRunAt },
      data: { nextRunAt: null },
    });
    if (!claimed.count) return null;
    const t = await tx.task.create({
      data: {
        userId,
        leadId: e.leadId,
        enrollmentId: e.id,
        stepId: step.id,
        type: CHANNEL_TASK[step.channel],
        title: `${CHANNEL_VERB[step.channel]} · step ${step.order + 1} of ${e.sequence.steps.length} (${e.sequence.name})`,
        dueAt: e.nextRunAt ?? now,
        draft: draft as Prisma.InputJsonValue,
        variant: step.templateBId ? variant : null,
        templateId: templateId ?? null,
      },
    });
    // nextRunAt stays cleared while the task waits; completing the task schedules the next step.
    return { taskId: t.id, userId, ai: step.mode === "AI" };
  });
}

/** Advances a sequence after its task was done or skipped, scheduling the next step. */
export async function advanceEnrollment(tx: Tx, enrollmentId: string, now = new Date()) {
  const e = await tx.sequenceEnrollment.findUnique({
    where: { id: enrollmentId },
    include: { sequence: { include: { steps: { orderBy: { order: "asc" } }, user: { include: { settings: true } } } } },
  });
  if (!e || e.status !== "ACTIVE") return;
  const nextIndex = e.currentStep + 1;
  const next = e.sequence.steps[nextIndex];
  if (!next) {
    await tx.sequenceEnrollment.update({ where: { id: e.id }, data: { status: "COMPLETED", currentStep: nextIndex, nextRunAt: null } });
    await tx.lead.update({ where: { id: e.leadId }, data: { nextFollowUpAt: null } });
    return;
  }
  const s = e.sequence.user.settings;
  const w = s ? workHours(s) : { timezone: "UTC", workStartHour: 9, workEndHour: 18, workDays: [1, 2, 3, 4, 5] };
  // Never schedule the next step sooner than 1 day after this one was done.
  const due = stepDueAt(e.startedAt, next.dayOffset, w, addDays(now, 1));
  await tx.sequenceEnrollment.update({ where: { id: e.id }, data: { currentStep: nextIndex, nextRunAt: due } });
  await tx.lead.update({ where: { id: e.leadId }, data: { nextFollowUpAt: due } });
}

/**
 * Pauses (or stops) a lead's active sequences — or just one enrollment — and closes their open step
 * tasks. Stopping also covers paused ones: a reply pauses first, and its classification (e.g.
 * unsubscribe) must still be able to stop them for good.
 */
export async function haltLeadSequences(tx: Tx, leadId: string, mode: "pause" | "stop", reason: string, enrollmentId?: string) {
  const active = await tx.sequenceEnrollment.findMany({
    where: { leadId, status: { in: mode === "stop" ? ["ACTIVE", "PAUSED"] : ["ACTIVE"] }, ...(enrollmentId ? { id: enrollmentId } : {}) },
    select: { id: true },
  });
  if (!active.length) return 0;
  const ids = active.map((a) => a.id);
  await tx.sequenceEnrollment.updateMany({
    where: { id: { in: ids } },
    data: { status: mode === "stop" ? "STOPPED" : "PAUSED", pausedReason: reason, nextRunAt: null },
  });
  await tx.task.updateMany({ where: { enrollmentId: { in: ids }, status: { in: ["OPEN", "SNOOZED"] } }, data: { status: "SKIPPED" } });
  return ids.length;
}

/** Resumes a paused enrollment: the current step becomes due again (at the next working time). */
export async function resumeEnrollment(userId: string, enrollmentId: string) {
  const enrollment = await prisma.sequenceEnrollment.findFirst({
    where: { id: enrollmentId, status: "PAUSED", sequence: { userId } },
    select: { lead: { select: { id: true, email: true, phone: true, websiteDomain: true } } },
  });
  if (!enrollment) return;
  if ((await doNotContactMatches(userId, [enrollment.lead])).size) {
    throw new PublicError("This lead is on your do-not-contact list");
  }
  const settings = await loadSettings(userId);
  const due = stepDueAt(new Date(), 0, workHours(settings));
  await prisma.$transaction([
    prisma.sequenceEnrollment.updateMany({
      where: { id: enrollmentId, status: "PAUSED", sequence: { userId } },
      data: { status: "ACTIVE", pausedReason: null, nextRunAt: due },
    }),
    prisma.lead.update({ where: { id: enrollment.lead.id }, data: { nextFollowUpAt: due } }),
  ]);
}

// ───────────── Do-not-contact ─────────────

export function dncKeys(lead: { email?: string | null; phone?: string | null; websiteDomain?: string | null }) {
  const keys: { kind: "EMAIL" | "DOMAIN" | "PHONE"; value: string }[] = [];
  if (lead.email) {
    keys.push({ kind: "EMAIL", value: lead.email.toLowerCase() });
    keys.push({ kind: "DOMAIN", value: lead.email.split("@")[1]?.toLowerCase() ?? "" });
  }
  if (lead.websiteDomain) keys.push({ kind: "DOMAIN", value: lead.websiteDomain.toLowerCase() });
  if (lead.phone) keys.push({ kind: "PHONE", value: lead.phone });
  return keys.filter((k) => k.value);
}

/** Returns the ids of leads that match the do-not-contact list. */
export async function doNotContactMatches(
  userId: string,
  leads: { id: string; email?: string | null; phone?: string | null; websiteDomain?: string | null }[],
) {
  const all = leads.flatMap((l) => dncKeys(l).map((k) => ({ ...k, leadId: l.id })));
  if (!all.length) return new Set<string>();
  const hits = await prisma.doNotContact.findMany({
    where: { userId, OR: all.map(({ kind, value }) => ({ kind, value })) },
    select: { kind: true, value: true },
  });
  const hitKeys = new Set(hits.map((h) => `${h.kind}:${h.value}`));
  return new Set(all.filter((k) => hitKeys.has(`${k.kind}:${k.value}`)).map((k) => k.leadId));
}
