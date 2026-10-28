import { prisma } from "@leadflow/db";
import { todayRange } from "@/lib/sequences/schedule";
import { formatDate } from "@/lib/time";

const MINUTE = 60_000;

/** Morning digest text: what's due today, overdue, meetings, drafts, and yesterday's activity. */
export async function buildDigest(userId: string, tz: string, now = new Date()) {
  const { start, end } = todayRange(now, tz);
  const yesterday = new Date(start.getTime() - 24 * 60 * MINUTE);
  const [dueToday, overdue, meetings, drafts, sentYesterday, replies] = await Promise.all([
    prisma.task.findMany({
      where: { userId, status: { in: ["OPEN", "SNOOZED"] }, dueAt: { gte: start, lt: end } },
      include: { lead: { select: { name: true } } },
      orderBy: { dueAt: "asc" },
      take: 50,
    }),
    prisma.task.count({ where: { userId, status: "OPEN", dueAt: { lt: start } } }),
    prisma.meeting.findMany({
      where: { lead: { userId, deletedAt: null }, startsAt: { gte: start, lt: end } },
      include: { lead: { select: { name: true } } },
      orderBy: { startsAt: "asc" },
    }),
    prisma.task.count({ where: { userId, status: "OPEN", draft: { path: ["source"], equals: "ai" }, dueAt: { lt: end } } }),
    prisma.interaction.count({ where: { lead: { userId }, type: { in: ["EMAIL", "DM", "LOOM", "CALL"] }, direction: "OUT", occurredAt: { gte: yesterday, lt: start } } }),
    prisma.interaction.count({ where: { lead: { userId }, direction: "IN", occurredAt: { gte: yesterday, lt: start } } }),
  ]);

  const count = (type: string) => dueToday.filter((t) => t.type === type).length;
  const lines = [
    `📅 ${formatDate(now, tz)}`,
    `Due today: ${dueToday.length} (emails ${count("EMAIL") + count("FOLLOWUP")}, calls ${count("CALL")}, Looms ${count("LOOM")}, DMs ${count("DM")})`,
    overdue ? `⚠️ Overdue: ${overdue}` : null,
    drafts ? `✍️ AI drafts ready: ${drafts}` : null,
    meetings.length ? `🤝 Meetings: ${meetings.map((m) => `${formatDate(m.startsAt, tz, true).split(", ").pop()} ${m.lead.name}`).join(", ")}` : null,
    `Yesterday: ${sentYesterday} touches sent, ${replies} replies received`,
    dueToday.length ? "" : null,
    ...dueToday.slice(0, 8).map((t) => `• ${t.lead?.name ?? ""} — ${t.title.split(" · ")[0]}`),
  ].filter((l) => l !== null);
  return { title: "Good morning — your LeadFlow day", body: lines.join("\n") };
}
