"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlarmClock,
  Bell,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  Loader2,
  Mail,
  MessageCircle,
  MoreHorizontal,
  PhoneCall,
  SkipForward,
  Sparkles,
  Video,
  type LucideIcon,
} from "lucide-react";
import { draftTask, markSent, skipTask, snoozeTask } from "@/app/(app)/tasks/actions";
import { AiBadge } from "@/components/ai/ai-ui";
import { Composer, type ComposerChannel } from "@/components/outreach/composer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toastResult } from "@/lib/toast-result";
import { cn } from "@/lib/utils";
import { safeHref } from "@/lib/safe-href";

export type TodayTask = {
  id: string;
  type: "EMAIL" | "CALL" | "LOOM" | "DM" | "FOLLOWUP" | "REMINDER" | "MEETING";
  title: string;
  status: string;
  dueAt: string;
  dueLabel: string;
  overdue: boolean;
  lead: { id: string; name: string; company: string | null; email: string | null } | null;
  draft: {
    subject?: string | null;
    body?: string | null;
    source?: string;
    aiPending?: boolean;
    aiError?: string;
    action?: string;
    reason?: string;
    missing?: string[];
  } | null;
  fallback: { scriptId: string; kind: string; body: string } | null;
  variant: string | null;
  fromSequence: boolean;
};

type Meeting = { id: string; leadId: string; leadName: string; label: string; location: string | null; past: boolean };

const GROUPS: { key: string; label: string; icon: LucideIcon; types: TodayTask["type"][] }[] = [
  { key: "email", label: "Emails to send", icon: Mail, types: ["EMAIL", "FOLLOWUP"] },
  { key: "call", label: "Calls to make", icon: PhoneCall, types: ["CALL"] },
  { key: "loom", label: "Looms to record", icon: Video, types: ["LOOM"] },
  { key: "dm", label: "DMs to send", icon: MessageCircle, types: ["DM"] },
  { key: "reminder", label: "Reminders", icon: Bell, types: ["REMINDER", "MEETING"] },
];

const CHANNEL: Partial<Record<TodayTask["type"], ComposerChannel>> = { EMAIL: "email", FOLLOWUP: "email", CALL: "call", LOOM: "loom", DM: "dm" };
const DM_PLATFORM: Record<string, string> = { DM_INSTAGRAM: "instagram", DM_LINKEDIN: "linkedin", DM_FACEBOOK: "facebook" };

function DraftBadge({ t }: { t: TodayTask }) {
  const d = t.draft;
  if (d?.aiPending) return <Badge variant="secondary"><Loader2 className="animate-spin" /> AI drafting</Badge>;
  if (d?.aiError) return <Badge variant="destructive" title={d.aiError}>Draft failed</Badge>;
  if (d?.body) {
    const label = d.source === "ai" ? "AI draft ready" : d.source === "reply" ? "Suggested reply" : "Template ready";
    return <Badge variant="success">{label}{t.variant ? ` · ${t.variant}` : ""}</Badge>;
  }
  if (t.fallback) return <Badge variant="outline">Script saved</Badge>;
  return null;
}

function TaskRow({ t, hasAiKey, onOpen }: { t: TodayTask; hasAiKey: boolean; onOpen: () => void }) {
  const [pending, startTransition] = useTransition();
  const [date, setDate] = useState("");
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => startTransition(async () => void toastResult(await fn()));
  const canCompose = !!CHANNEL[t.type] && !!t.lead;
  const suggestion = t.draft?.action && t.draft.action !== "email" && t.type === "EMAIL" ? t.draft.action : null;

  return (
    <li className={cn("flex flex-col gap-2 py-3 sm:flex-row sm:items-center", pending && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {t.lead ? (
            <Link href={`/leads/${t.lead.id}`} className="font-medium hover:underline">
              {t.lead.name}
            </Link>
          ) : (
            <span className="font-medium">Reminder</span>
          )}
          {t.lead?.company && t.lead.company !== t.lead.name && <span className="text-sm text-muted-foreground">{t.lead.company}</span>}
          <DraftBadge t={t} />
          {t.overdue && <Badge variant="destructive">Overdue</Badge>}
          {suggestion && <Badge variant="warning">AI suggests: {suggestion}</Badge>}
        </div>
        <p className="truncate text-sm text-muted-foreground">
          {t.title} · {t.dueLabel}
        </p>
        {t.draft?.reason && <p className="truncate text-xs text-muted-foreground italic">{t.draft.reason}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-1.5">
        {canCompose ? (
          <Button size="sm" onClick={onOpen}>
            Open
          </Button>
        ) : (
          t.lead && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => markSent({ leadId: t.lead!.id, taskId: t.id, channel: "done" }))}>
              <Check /> Done
            </Button>
          )
        )}
        {canCompose && hasAiKey && (!t.draft?.body || t.draft.aiError) && !t.draft?.aiPending && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => draftTask(t.id))}>
            <Sparkles /> Draft <AiBadge />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="More actions" disabled={pending}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Snooze</DropdownMenuLabel>
            {[1, 3, 7].map((d) => (
              <DropdownMenuItem key={d} onSelect={() => run(() => snoozeTask(t.id, { days: d }))}>
                <AlarmClock /> {d === 7 ? "1 week" : `${d} day${d > 1 ? "s" : ""}`}
              </DropdownMenuItem>
            ))}
            <div className="flex gap-1 p-1" onKeyDown={(e) => e.stopPropagation()}>
              <Input type="date" aria-label="Reschedule to" className="h-8" value={date} onChange={(e) => setDate(e.target.value)} />
              <Button size="sm" variant="outline" disabled={!date} onClick={() => run(() => snoozeTask(t.id, { date }))}>
                <CalendarDays />
              </Button>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => run(() => skipTask(t.id))}>
              <SkipForward /> {t.fromSequence ? "Skip this step" : "Dismiss"}
            </DropdownMenuItem>
            {t.lead && canCompose && (
              <DropdownMenuItem onSelect={() => run(() => markSent({ leadId: t.lead!.id, taskId: t.id, channel: "done" }))}>
                <Check /> Mark done without logging
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function TaskDialog({ task, onClose }: { task: TodayTask; onClose: () => void }) {
  const channel = CHANNEL[task.type]!;
  const body = task.draft?.body ?? task.fallback?.body ?? "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{task.lead?.name}</DialogTitle>
          <DialogDescription>{task.title}</DialogDescription>
        </DialogHeader>
        {task.draft?.missing?.length ? (
          <p className="rounded-md bg-warning/15 p-2 text-xs text-amber-800 dark:text-warning">
            Template fallback used for {task.draft.missing.map((m) => `{${m}}`).join(", ")} — check the wording before sending.
          </p>
        ) : null}
        {task.draft?.aiError && <p className="text-sm text-destructive">{task.draft.aiError}</p>}
        <Composer
          leadId={task.lead!.id}
          channel={channel}
          subjects={task.draft?.subject ? [task.draft.subject] : []}
          body={body}
          taskId={task.id}
          scriptId={task.draft?.body ? undefined : task.fallback?.scriptId}
          dmPlatform={task.fallback ? DM_PLATFORM[task.fallback.kind] : undefined}
          onDone={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: "danger" | "good" }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-0.5 text-2xl font-semibold tabular-nums", tone === "danger" && "text-destructive", tone === "good" && "text-success")}>{value}</p>
    </div>
  );
}

export function TodayBoard({
  tasks,
  upcoming,
  meetings,
  sendStatus,
  hasAiKey,
}: {
  tasks: TodayTask[];
  upcoming: TodayTask[];
  meetings: Meeting[];
  sendStatus: { sentToday: number; limit: number };
  hasAiKey: boolean;
}) {
  const [open, setOpen] = useState<TodayTask | null>(null);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const overdue = tasks.filter((t) => t.overdue);
  const today = tasks.filter((t) => !t.overdue);
  const drafts = tasks.filter((t) => t.draft?.body && t.draft.source !== "template").length;

  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Due today" value={today.length} />
        <Stat label="Overdue" value={overdue.length} tone={overdue.length ? "danger" : undefined} />
        <Stat label="AI drafts ready" value={drafts} />
        <Stat label="Emails sent today" value={`${sendStatus.sentToday}/${sendStatus.limit}`} tone={sendStatus.sentToday >= sendStatus.limit ? "danger" : undefined} />
        <Stat label="Meetings" value={meetings.filter((m) => !m.past).length} />
      </div>

      {meetings.length > 0 && (
        <Card className="gap-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="size-4" /> Meetings
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {meetings.map((m) => (
              <div key={m.id} className={cn("flex flex-wrap items-center gap-2 text-sm", m.past && "text-muted-foreground")}>
                <span className="font-medium tabular-nums">{m.label}</span>
                <Link href={`/leads/${m.leadId}`} className="hover:underline">
                  {m.leadName}
                </Link>
                {safeHref(m.location) && (
                  <a href={safeHref(m.location)!} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    Join
                  </a>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {overdue.length > 0 && (
        <Card className="gap-2 border-destructive/30">
          <CardHeader>
            <CardTitle className="text-destructive">Overdue ({overdue.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {overdue.map((t) => (
                <TaskRow key={t.id} t={t} hasAiKey={hasAiKey} onOpen={() => setOpen(t)} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {GROUPS.map((g) => {
        const list = today.filter((t) => g.types.includes(t.type));
        if (!list.length) return null;
        return (
          <Card key={g.key} className="gap-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <g.icon className="size-4" /> {g.label} ({list.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {list.map((t) => (
                  <TaskRow key={t.id} t={t} hasAiKey={hasAiKey} onOpen={() => setOpen(t)} />
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}

      {tasks.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">
            🎉 Nothing due today.{" "}
            <Link href="/leads" className="text-primary hover:underline">
              Add leads to a sequence
            </Link>{" "}
            to fill your queue.
          </CardContent>
        </Card>
      )}

      {upcoming.length > 0 && (
        <div>
          <button className="flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground" onClick={() => setShowUpcoming((s) => !s)}>
            Next 3 days ({upcoming.length}) <ChevronDown className={cn("size-4", showUpcoming && "rotate-180")} />
          </button>
          {showUpcoming && (
            <ul className="mt-2 divide-y rounded-lg border px-4">
              {upcoming.map((t) => (
                <TaskRow key={t.id} t={t} hasAiKey={hasAiKey} onOpen={() => setOpen(t)} />
              ))}
            </ul>
          )}
        </div>
      )}

      {open && open.lead && <TaskDialog task={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
