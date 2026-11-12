/**
 * Scheduled background work. Run by worker/index.ts (BullMQ), but every function here is a plain
 * async function so it can also be called directly (e.g. from tests or a one-off script).
 */
import { prisma } from "@leadflow/db";
import { draftTaskWithAi } from "@/lib/ai/followup";
import { notify } from "@/lib/notify";
import { rescoreLeads } from "@/lib/rescore";
import { createDueTasks } from "@/lib/sequences/engine";
import { buildDigest } from "@/lib/digest";
import { zonedParts } from "@/lib/sequences/schedule";
import { emitEvent, retryWebhooks } from "@/lib/integrations";

const MINUTE = 60_000;
// Tasks of soft-deleted leads (reminders without a lead are kept).
const NOT_DELETED = { OR: [{ leadId: null }, { lead: { deletedAt: null } }] };

export { buildDigest };

/** Every few minutes: turn due sequence steps into tasks. Returns task ids that need an AI draft. */
export async function sequenceTick(now = new Date()) {
  const { created } = await createDueTasks(now);
  return created.filter((c) => c.ai).map((c) => c.taskId);
}

export async function aiDraft(taskId: string) {
  return draftTaskWithAi(taskId);
}

/** Every minute: wake snoozed tasks, meeting reminders, "tasks due" alerts, morning digests, webhook retries. */
export async function minuteTick(now = new Date()) {
  // Snoozed tasks whose time has come are open again.
  await prisma.task.updateMany({ where: { status: "SNOOZED", dueAt: { lte: now }, ...NOT_DELETED }, data: { status: "OPEN", notifiedAt: null } });

  await meetingReminders(now);
  await dueTaskAlerts(now);
  await morningDigests(now);
  await retryWebhooks(now);
}

async function meetingReminders(now: Date) {
  const soon = await prisma.meeting.findMany({
    where: { reminderSentAt: null, startsAt: { gt: now, lte: new Date(now.getTime() + 30 * MINUTE) }, lead: { deletedAt: null } },
    include: { lead: { select: { id: true, name: true, userId: true } } },
  });
  for (const m of soon) {
    // Claim before sending so an overlapping tick (or a second worker) can't remind twice.
    const claimed = await prisma.meeting.updateMany({ where: { id: m.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!claimed.count) continue;
    const mins = Math.max(1, Math.round((m.startsAt.getTime() - now.getTime()) / MINUTE));
    await notify(m.lead.userId, {
      type: "meeting",
      title: `Meeting with ${m.lead.name} in ${mins} min`,
      body: m.location ?? m.notes ?? undefined,
      link: `/leads/${m.lead.id}`,
    });
  }
}

async function dueTaskAlerts(now: Date) {
  const due = await prisma.task.findMany({
    where: { status: "OPEN", dueAt: { lte: now }, notifiedAt: null, ...NOT_DELETED },
    include: { lead: { select: { name: true } } },
    orderBy: { dueAt: "asc" },
  });
  const byUser = new Map<string, typeof due>();
  for (const t of due) byUser.set(t.userId, [...(byUser.get(t.userId) ?? []), t]);

  for (const [userId, found] of byUser) {
    // Claim before sending; only the tasks this tick claimed are announced.
    const claimable = found.map((t) => t.id);
    await prisma.task.updateMany({ where: { id: { in: claimable }, notifiedAt: null }, data: { notifiedAt: now } });
    const mine = new Set(
      (await prisma.task.findMany({ where: { id: { in: claimable }, notifiedAt: now }, select: { id: true } })).map((t) => t.id),
    );
    const tasks = found.filter((t) => mine.has(t.id));
    if (!tasks.length) continue;
    const overdue = await prisma.task.count({ where: { userId, status: "OPEN", dueAt: { lt: new Date(now.getTime() - 24 * 60 * MINUTE) }, ...NOT_DELETED } });
    const names = tasks.slice(0, 4).map((t) => `• ${t.title.split(" · ")[0]} — ${t.lead?.name ?? "reminder"}`);
    await notify(userId, {
      type: "followup_due",
      title: tasks.length === 1 ? `Due now: ${tasks[0].lead?.name ?? tasks[0].title}` : `${tasks.length} follow-ups due`,
      body: [...names, tasks.length > 4 ? `…and ${tasks.length - 4} more` : "", overdue ? `${overdue} overdue from earlier days` : ""]
        .filter(Boolean)
        .join("\n"),
      link: "/",
    });
    await emitEvent(userId, "task.due", {
      overdue,
      tasks: tasks.map((t) => ({ id: t.id, type: t.type, title: t.title, dueAt: t.dueAt.toISOString(), leadId: t.leadId, leadName: t.lead?.name ?? null })),
    });
  }
}

async function morningDigests(now: Date) {
  const users = await prisma.settings.findMany({ where: { digestEnabled: true } });
  for (const s of users) {
    const local = zonedParts(now, s.timezone);
    const hhmm = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
    if (hhmm < s.digestTime || s.digestLastSentOn === local.date) continue;

    // Claim today's digest first so a slow send can't produce a duplicate.
    const claimed = await prisma.settings.updateMany({
      where: { id: s.id, OR: [{ digestLastSentOn: null }, { digestLastSentOn: { not: local.date } }] },
      data: { digestLastSentOn: local.date },
    });
    if (!claimed.count) continue;
    await notify(s.userId, { type: "digest", ...(await buildDigest(s.userId, s.timezone, now)), link: "/" });
  }
}

/** Every few hours: recompute every lead's score (engagement and audits change over time). */
export async function rescoreAll() {
  const users = await prisma.user.findMany({ select: { id: true } });
  let changed = 0;
  for (const u of users) changed += await rescoreLeads({ userId: u.id });
  return changed;
}
