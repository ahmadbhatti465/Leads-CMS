"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type InteractionType, type Prisma } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { AgentsError } from "@/lib/ai/agents-client";
import { classifyAndApply, draftTaskWithAi, type ClassifyOutcome } from "@/lib/ai/followup";
import { addInteraction, advanceStageTo, assertLeadOwner } from "@/lib/leads/service";
import { emailSendStatus, isDoNotContact } from "@/lib/outreach";
import { advanceEnrollment, type TaskDraft } from "@/lib/sequences/engine";
import { addDays, nextWorkingTime } from "@/lib/sequences/schedule";
import { getSettings, requireUserId } from "@/lib/session";
import { zonedToUtc } from "@/lib/time";
import { rescoreSoon } from "@/lib/rescore";
import { transaction } from "@/lib/integrations";

function revalidateAll(leadId?: string | null) {
  revalidatePath("/");
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

const CHANNEL_TYPE: Record<string, InteractionType> = { email: "EMAIL", dm: "DM", call: "CALL", loom: "LOOM" };

const PENDING = ["OPEN", "SNOOZED"] as const;
const ALREADY_DONE = "This task was already completed or skipped (maybe in another tab).";

class TaskAlreadyClosed extends Error {}

/**
 * Closes a task only if it's still open, inside the caller's transaction. A double click or a second
 * tab therefore can't complete it twice — which would also advance its sequence by two steps.
 */
async function claimTask(tx: Prisma.TransactionClient, taskId: string, status: "DONE" | "SKIPPED") {
  const { count } = await tx.task.updateMany({
    where: { id: taskId, status: { in: [...PENDING] } },
    data: { status, completedAt: new Date() },
  });
  if (!count) throw new TaskAlreadyClosed();
}

const sentSchema = z.object({
  leadId: z.string().min(1),
  taskId: z.string().optional(),
  scriptId: z.string().optional(),
  channel: z.enum(["email", "dm", "call", "loom", "done"]),
  subject: z.string().max(500).optional(),
  body: z.string().max(20_000).optional(),
  platform: z.string().max(40).optional(),
  outcome: z.string().max(200).optional(),
  url: z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Enter a full link (https://…)" })]).optional(),
  confirmDnc: z.boolean().default(false),
});
export type MarkSentInput = z.input<typeof sentSchema>;

/**
 * "Mark as sent" / "Done": records exactly what was sent on the timeline, completes the task,
 * marks the script as used and moves the sequence to its next step. LeadFlow itself never sends.
 */
export async function markSent(input: MarkSentInput): Promise<ActionResult<{ warning?: string; dnc?: boolean }>> {
  const userId = await requireUserId();
  const parsed = sentSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const v = parsed.data;
  await assertLeadOwner(userId, v.leadId);

  const lead = await prisma.lead.findUniqueOrThrow({ where: { id: v.leadId }, select: { id: true, email: true, phone: true, websiteDomain: true } });
  if (v.channel !== "done" && !v.confirmDnc && (await isDoNotContact(userId, lead))) {
    return { ok: false, error: "This lead is on your do-not-contact list.", fieldErrors: { dnc: "confirm" } };
  }
  if (v.channel === "email" && !v.body?.trim()) return fail("The email body is empty.");
  if (v.channel === "loom" && !v.url) return fail("Paste the Loom link you sent.");

  const task = v.taskId ? await prisma.task.findFirst({ where: { id: v.taskId, userId } }) : null;
  if (v.taskId && !task) return fail("Task not found");
  if (task && task.leadId && task.leadId !== v.leadId) return fail("That task belongs to another lead");
  if (task && !(PENDING as readonly string[]).includes(task.status)) return fail(ALREADY_DONE);

  try {
    await transaction(async (tx) => {
      // Claim the task first: if it was closed meanwhile, nothing below is written.
      if (task) await claimTask(tx, task.id, "DONE");
      // The script id comes from the browser: keep it only if the script is this user's.
      const scriptId = v.scriptId
        ? ((await tx.script.findFirst({ where: { id: v.scriptId, lead: { userId } }, select: { id: true } }))?.id ?? null)
        : null;
      if (v.channel !== "done") {
        const row = await addInteraction(tx, v.leadId, {
          type: CHANNEL_TYPE[v.channel],
          direction: "OUT",
          subject: v.subject || null,
          body: v.body || null,
          outcome: v.outcome || null,
          url: v.url || null,
          platform: v.platform || (v.channel === "email" ? "email" : null),
          meta: { taskId: task?.id ?? null, scriptId } as Prisma.InputJsonValue,
        });
        // Attribution for analytics (which template / A-B variant / step produced this touch).
        if (task || scriptId) {
          await tx.interaction.update({
            where: { id: row.id },
            data: { templateId: task?.templateId, sequenceStepId: task?.stepId, variant: task?.variant, scriptId },
          });
        }
        await advanceStageTo(tx, userId, v.leadId, "contacted");
      }
      if (scriptId) await tx.script.update({ where: { id: scriptId }, data: { usedAt: new Date() } });
      if (task) {
        if (task.enrollmentId) await advanceEnrollment(tx, task.enrollmentId);
        else if (task.type !== "REMINDER") await tx.lead.update({ where: { id: v.leadId }, data: { nextFollowUpAt: null } });
      }
    });
  } catch (err) {
    if (err instanceof TaskAlreadyClosed) return fail(ALREADY_DONE);
    throw err;
  }

  revalidateAll(v.leadId);
  rescoreSoon([v.leadId]);
  let warning: string | undefined;
  if (v.channel === "email") {
    const { sentToday, limit } = await emailSendStatus(userId);
    if (sentToday >= limit) warning = `You've sent ${sentToday} emails today (your soft limit is ${limit}). Slow down to protect your inbox.`;
  }
  return { ok: true, message: v.channel === "done" ? "Done" : "Saved to timeline", data: { warning } };
}

export async function skipTask(taskId: string): Promise<ActionResult> {
  const userId = await requireUserId();
  const task = await prisma.task.findFirst({ where: { id: taskId, userId } });
  if (!task) return fail("Task not found");
  try {
    await transaction(async (tx) => {
      await claimTask(tx, taskId, "SKIPPED");
      if (task.enrollmentId) await advanceEnrollment(tx, task.enrollmentId);
    });
  } catch (err) {
    if (err instanceof TaskAlreadyClosed) return fail(ALREADY_DONE);
    throw err;
  }
  revalidateAll(task.leadId);
  return { ok: true, message: task.enrollmentId ? "Step skipped — next step scheduled" : "Skipped" };
}

/** Snooze by N days, or reschedule to a specific date (yyyy-mm-dd, user's timezone). */
const snoozeSchema = z.object({
  days: z.number().int().min(1).max(365).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date").optional(),
});

export async function snoozeTask(taskId: string, input: z.input<typeof snoozeSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsedUntil = snoozeSchema.safeParse(input);
  if (!parsedUntil.success) return firstIssue(parsedUntil.error);
  const until = parsedUntil.data;
  const task = await prisma.task.findFirst({ where: { id: taskId, userId } });
  if (!task) return fail("Task not found");
  const settings = await getSettings(userId);
  const w = { timezone: settings.timezone, workStartHour: settings.workStartHour, workEndHour: settings.workEndHour, workDays: settings.workDays };
  let dueAt: Date | null = null;
  if (until.date) dueAt = zonedToUtc(until.date, settings.timezone, settings.workStartHour);
  else if (until.days) dueAt = nextWorkingTime(addDays(new Date(), until.days), w);
  if (!dueAt) return fail("Pick a date");
  // Only open/snoozed tasks: snoozing a finished task would bring it back.
  const { count } = await prisma.task.updateMany({
    where: { id: taskId, status: { in: [...PENDING] } },
    data: { status: dueAt > new Date() ? "SNOOZED" : "OPEN", dueAt, notifiedAt: null },
  });
  if (!count) return fail(ALREADY_DONE);
  if (task.leadId) await prisma.lead.update({ where: { id: task.leadId }, data: { nextFollowUpAt: dueAt } });
  revalidateAll(task.leadId);
  return { ok: true, message: until.date ? "Rescheduled" : `Snoozed ${until.days} day${until.days === 1 ? "" : "s"}` };
}

/** Manually (re)draft a task with the follow-up agent. Uses AI. */
export async function draftTask(taskId: string): Promise<ActionResult<{ draft: TaskDraft }>> {
  const userId = await requireUserId();
  const task = await prisma.task.findFirst({ where: { id: taskId, userId } });
  if (!task) return fail("Task not found");
  try {
    const draft = await draftTaskWithAi(taskId);
    revalidateAll(task.leadId);
    return draft.aiError ? fail(draft.aiError) : { ok: true, message: "Draft ready", data: { draft } };
  } catch (err) {
    return fail(err instanceof AgentsError ? err.message : "AI draft failed");
  }
}

const reminderSchema = z.object({ leadId: z.string().min(1), title: z.string().trim().min(1).max(200), date: z.string().min(1) });

export async function createReminder(input: z.input<typeof reminderSchema>): Promise<ActionResult> {
  const userId = await requireUserId();
  const parsed = reminderSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  await assertLeadOwner(userId, parsed.data.leadId);
  const settings = await getSettings(userId);
  const dueAt = zonedToUtc(parsed.data.date, settings.timezone, settings.workStartHour);
  if (!dueAt) return fail("Invalid date");
  await prisma.task.create({ data: { userId, leadId: parsed.data.leadId, type: "REMINDER", title: parsed.data.title, dueAt } });
  revalidateAll(parsed.data.leadId);
  return { ok: true, message: "Reminder added" };
}

/** Classifies a pasted reply (uses AI) and applies the automatic follow-up rules. */
export async function classifyReply(interactionId: string): Promise<ActionResult<ClassifyOutcome | null>> {
  const userId = await requireUserId();
  try {
    const outcome = await classifyAndApply(userId, interactionId);
    const row = await prisma.interaction.findFirst({ where: { id: interactionId, lead: { userId } }, select: { leadId: true } });
    revalidateAll(row?.leadId);
    rescoreSoon([row?.leadId]);
    if (!outcome) return { ok: true, message: "Reply saved. Add an AI key to classify replies automatically.", data: null };
    return { ok: true, data: outcome };
  } catch (err) {
    return fail(err instanceof AgentsError ? err.message : "Couldn't classify the reply");
  }
}
