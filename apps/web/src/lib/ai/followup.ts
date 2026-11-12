import "server-only";
import { prisma, type Prisma, type ReplyClass } from "@leadflow/db";
import { notify } from "@/lib/notify";
import { planForReply, REPLY_LABEL_TEXT, type ReplyLabel } from "@/lib/replies";
import { addDays } from "@/lib/sequences/schedule";
import { haltLeadSequences, type TaskDraft } from "@/lib/sequences/engine";
import { advanceStageTo, changeStage } from "@/lib/leads/service";
import { loadSettings } from "@/lib/settings";
import { AgentsError, auditDigest, callAgent, leadPayload, profilePayload } from "./agents-client";
import { resolveProviders } from "./providers";
import { socialContext } from "./run";
import { logUsage } from "./usage";
import { emitSoon, transaction } from "@/lib/integrations";

const HISTORY_LIMIT = 30;

async function historyFor(leadId: string) {
  const rows = await prisma.interaction.findMany({
    where: { leadId, type: { not: "STAGE_CHANGE" } },
    orderBy: { occurredAt: "desc" },
    take: HISTORY_LIMIT,
  });
  return rows.reverse().map((i) => ({
    id: i.id,
    type: i.type,
    direction: i.direction,
    platform: i.platform,
    subject: i.subject,
    body: i.body,
    outcome: i.outcome,
    occurred_at: i.occurredAt.toISOString(),
  }));
}

/** Asks the follow-up agent to draft a sequence step. The draft waits on the task for the user. */
export async function draftTaskWithAi(taskId: string): Promise<TaskDraft> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      lead: { include: { socials: { select: { platform: true, url: true } } } },
      step: true,
      enrollment: { include: { sequence: { include: { _count: { select: { steps: true } } } } } },
    },
  });
  if (!task?.lead) throw new AgentsError("Task not found", 404);
  const userId = task.userId;
  const lead = task.lead;
  const [settings, history, audit] = await Promise.all([
    loadSettings(userId),
    historyFor(lead.id),
    prisma.audit.findFirst({ where: { leadId: lead.id, status: "DONE" }, orderBy: { createdAt: "desc" } }),
  ]);
  const channel = task.step?.channel ?? (task.type === "CALL" ? "CALL" : task.type === "DM" ? "DM" : task.type === "LOOM" ? "LOOM" : "EMAIL");

  let draft: TaskDraft;
  try {
    const providers = await resolveProviders(userId, "followup"); // throws when the budget hard stop is hit
    const res = await callAgent<{ draft: { action: string; reason: string; subject?: string; body?: string; wait_days?: number } }>(
      "followup",
      {
        lead: leadPayload(lead),
        profile: profilePayload(settings),
        providers,
        step: {
          channel,
          day_offset: task.step?.dayOffset ?? 0,
          step_number: (task.step?.order ?? 0) + 1,
          total_steps: task.enrollment?.sequence._count.steps ?? 1,
          instruction: task.step?.instruction ?? null,
        },
        history,
        research: lead.research ?? null,
        audit: auditDigest(audit),
        social: (await socialContext(lead.id, audit?.raw, lead.socials)).social,
      },
      180_000,
    );
    await logUsage(userId, lead.id, res.usage);
    const d = res.result.draft;
    draft = { source: "ai", subject: d.subject ?? null, body: d.body ?? null, action: d.action, reason: d.reason };
  } catch (err) {
    const e = err instanceof AgentsError ? err : new AgentsError("AI draft failed");
    await logUsage(userId, lead.id, e.usage);
    draft = { source: "ai", aiError: e.message };
  }

  // The user may have finished or skipped the task while the AI was writing: don't touch it then.
  const { count } = await prisma.task.updateMany({
    where: { id: taskId, status: { in: ["OPEN", "SNOOZED"] } },
    data: { draft: draft as Prisma.InputJsonValue },
  });
  if (count && !draft.aiError) {
    await notify(userId, { type: "draft_ready", title: `Draft ready for ${lead.name}`, body: draft.reason, link: "/" });
  }
  return draft;
}

export type ClassifyOutcome = {
  label: ReplyLabel;
  summary: string;
  suggestedResponse: string | null;
  actions: string[];
};

/**
 * Classifies a pasted reply and applies the follow-up rules: stage change, pause/stop sequences,
 * do-not-contact, remind-later task, and a task holding the suggested response.
 */
export async function classifyAndApply(userId: string, interactionId: string): Promise<ClassifyOutcome | null> {
  const interaction = await prisma.interaction.findFirst({
    where: { id: interactionId, lead: { userId } },
    include: { lead: { include: { socials: { select: { platform: true, url: true } } } } },
  });
  if (!interaction?.body) return null;
  const lead = interaction.lead;
  const [settings, providers, history] = await Promise.all([
    loadSettings(userId),
    resolveProviders(userId, "reply_classifier"),
    historyFor(lead.id),
  ]);
  if (!providers.length) return null;

  const res = await callAgent<{
    classification: { label: ReplyLabel; confidence: number; summary: string; remind_in_days: number | null; suggested_subject: string | null; suggested_response: string | null };
  }>("classify", {
    lead: leadPayload(lead),
    profile: profilePayload(settings),
    providers,
    reply: interaction.body,
    history: history.filter((h) => h.id !== interactionId),
  }).catch(async (err) => {
    if (err instanceof AgentsError) await logUsage(userId, lead.id, err.usage);
    throw err;
  });
  await logUsage(userId, lead.id, res.usage);

  const c = res.result.classification;
  const plan = planForReply(c.label, c.remind_in_days);
  const actions: string[] = [];

  await transaction(async (tx) => {
    await tx.interaction.update({
      where: { id: interactionId },
      data: { classification: c.label as ReplyClass, meta: { summary: c.summary, confidence: c.confidence } },
    });
    const halted = await haltLeadSequences(tx, lead.id, plan.sequence, `Reply: ${REPLY_LABEL_TEXT[c.label]}`);
    if (halted) actions.push(plan.sequence === "stop" ? "Sequence stopped" : "Sequence paused");

    if (plan.stageKey === "lost") {
      const lost = await tx.pipelineStage.findUnique({ where: { userId_key: { userId, key: "lost" } } });
      if (lost && (await changeStage(tx, userId, lead.id, lost.id, `Reply classified as ${REPLY_LABEL_TEXT[c.label]}`))) actions.push("Moved to Lost");
    } else if (plan.stageKey) {
      await advanceStageTo(tx, userId, lead.id, plan.stageKey);
    }

    if (plan.addToDoNotContact && lead.email) {
      await tx.doNotContact.upsert({
        where: { userId_kind_value: { userId, kind: "EMAIL", value: lead.email.toLowerCase() } },
        update: {},
        create: { userId, kind: "EMAIL", value: lead.email.toLowerCase(), reason: "Asked to unsubscribe" },
      });
      actions.push("Added to do-not-contact");
    }

    if (plan.remindInDays) {
      const due = addDays(new Date(), plan.remindInDays);
      await tx.task.create({
        data: {
          userId,
          leadId: lead.id,
          type: "REMINDER",
          title: c.label === "OUT_OF_OFFICE" ? `${lead.name} should be back — resume outreach?` : `Check back with ${lead.name} (said “not now”)`,
          dueAt: due,
          draft: { source: "none", reason: c.summary } as Prisma.InputJsonValue,
        },
      });
      await tx.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: due } });
      actions.push(`Reminder in ${plan.remindInDays} days`);
    }

    if (plan.replyTask && c.suggested_response) {
      await tx.task.create({
        data: {
          userId,
          leadId: lead.id,
          type: "FOLLOWUP",
          title: `Reply to ${lead.name} (${REPLY_LABEL_TEXT[c.label].toLowerCase()})`,
          dueAt: new Date(),
          draft: {
            source: "reply",
            subject: c.suggested_subject ?? (interaction.subject ? `Re: ${interaction.subject.replace(/^re:\s*/i, "")}` : null),
            body: c.suggested_response,
            reason: c.summary,
          } as Prisma.InputJsonValue,
        },
      });
      actions.push("Suggested reply ready");
    }
  });

  emitSoon(userId, "reply.classified", {
    leadId: lead.id,
    interactionId,
    label: c.label,
    confidence: c.confidence,
    summary: c.summary,
    actions,
    suggestedResponse: c.suggested_response,
  });
  await notify(userId, {
    type: "reply",
    title: `${lead.name}: ${REPLY_LABEL_TEXT[c.label]}`,
    body: c.summary,
    link: `/leads/${lead.id}`,
  });
  return { label: c.label, summary: c.summary, suggestedResponse: c.suggested_response, actions };
}
