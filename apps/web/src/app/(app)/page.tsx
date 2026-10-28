import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { emailSendStatus } from "@/lib/outreach";
import { todayRange } from "@/lib/sequences/schedule";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { TodayBoard, type TodayTask } from "./today-board";

export const metadata: Metadata = { title: "Today" };

const DAY = 86_400_000;
const SCRIPT_FOR: Record<string, string[]> = { CALL: ["CALL"], LOOM: ["LOOM"], DM: ["DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"] };

export default async function TodayPage() {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const tz = settings.timezone;
  const now = new Date();
  const { start, end } = todayRange(now, tz);

  const [tasks, upcoming, meetings, sendStatus, keyCount, leadCount, sequenceCount] = await Promise.all([
    prisma.task.findMany({
      where: { userId, status: { in: ["OPEN", "SNOOZED"] }, dueAt: { lt: end }, OR: [{ leadId: null }, { lead: { deletedAt: null } }] },
      orderBy: { dueAt: "asc" },
      take: 200,
      include: { lead: { select: { id: true, name: true, company: true, email: true } }, step: { select: { channel: true } } },
    }),
    prisma.task.findMany({
      where: { userId, status: { in: ["OPEN", "SNOOZED"] }, dueAt: { gte: end, lt: new Date(end.getTime() + 3 * DAY) }, lead: { deletedAt: null } },
      orderBy: { dueAt: "asc" },
      take: 50,
      include: { lead: { select: { id: true, name: true, company: true, email: true } }, step: { select: { channel: true } } },
    }),
    prisma.meeting.findMany({
      where: { lead: { userId, deletedAt: null }, startsAt: { gte: new Date(now.getTime() - 2 * 3_600_000), lt: new Date(end.getTime() + DAY) } },
      orderBy: { startsAt: "asc" },
      include: { lead: { select: { id: true, name: true } } },
    }),
    emailSendStatus(userId),
    prisma.apiKey.count({ where: { userId } }),
    prisma.lead.count({ where: { userId, deletedAt: null } }),
    prisma.sequence.count({ where: { userId } }),
  ]);

  // For call/Loom/DM tasks without a draft, fall back to the lead's latest saved script.
  const leadIds = [...new Set([...tasks, ...upcoming].map((t) => t.leadId).filter(Boolean))] as string[];
  const scripts = await prisma.script.findMany({
    where: { leadId: { in: leadIds }, kind: { in: ["CALL", "LOOM", "DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"] } },
    orderBy: { version: "desc" },
    select: { id: true, leadId: true, kind: true, content: true },
  });

  const toView = (t: (typeof tasks)[number]): TodayTask => {
    const draft = (t.draft ?? null) as TodayTask["draft"];
    let fallback: TodayTask["fallback"] = null;
    if (!draft?.body && SCRIPT_FOR[t.type]) {
      const s = scripts.find((x) => x.leadId === t.leadId && SCRIPT_FOR[t.type].includes(x.kind));
      if (s) fallback = { scriptId: s.id, kind: s.kind, body: String((s.content as { body?: string }).body ?? "") };
    }
    return {
      id: t.id,
      type: t.type,
      title: t.title,
      status: t.status,
      dueAt: t.dueAt.toISOString(),
      dueLabel: formatDate(t.dueAt, tz, true),
      overdue: t.dueAt < start,
      lead: t.lead,
      draft,
      fallback,
      variant: t.variant,
      fromSequence: !!t.enrollmentId,
    };
  };

  const checklist = [
    { done: !!settings.myName && !!settings.services, label: "Fill in your profile", href: "/settings/profile" },
    { done: keyCount > 0, label: "Add an AI provider key", href: "/settings/ai" },
    { done: leadCount > 0, label: "Import your leads", href: "/leads/import" },
    { done: sequenceCount > 0, label: "Create a follow-up sequence", href: "/sequences/new" },
    { done: settings.digestEnabled || !!settings.telegramChatId, label: "Set up phone alerts (Telegram)", href: "/settings/notifications" },
  ];
  const setupLeft = checklist.filter((c) => !c.done);

  return (
    <>
      <PageHeader title="Today" description={formatDate(now, tz)} />
      <div className="grid gap-6">
        <TodayBoard
          tasks={tasks.map(toView)}
          upcoming={upcoming.map(toView)}
          meetings={meetings.map((m) => ({ id: m.id, leadId: m.lead.id, leadName: m.lead.name, label: formatDate(m.startsAt, tz, true), location: m.location, past: m.startsAt < now }))}
          sendStatus={sendStatus}
          hasAiKey={keyCount > 0}
        />
        {setupLeft.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Getting started</CardTitle>
              <CardDescription>{checklist.length - setupLeft.length} of {checklist.length} done</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-1 sm:grid-cols-2">
                {checklist.map((c) => (
                  <li key={c.label}>
                    <Link href={c.href} className="flex items-center gap-2 rounded-md p-1.5 text-sm hover:bg-accent">
                      {c.done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-muted-foreground" />}
                      <span className={c.done ? "text-muted-foreground line-through" : ""}>{c.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
