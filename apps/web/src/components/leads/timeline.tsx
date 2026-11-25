"use client";

import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ExternalLink,
  Mail,
  MessageCircle,
  PhoneCall,
  StickyNote,
  Trash2,
  Video,
  type LucideIcon,
} from "lucide-react";
import { deleteInteraction } from "@/app/(app)/leads/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/copy-button";
import { formatDate, relativeTime } from "@/lib/time";
import { toastResult } from "@/lib/toast-result";
import { cn } from "@/lib/utils";
import { socialMeta } from "./social-icon";
import { safeHref } from "@/lib/safe-href";

export type TimelineItem = {
  id: string;
  type: "EMAIL" | "CALL" | "LOOM" | "DM" | "NOTE" | "STAGE_CHANGE" | "MEETING";
  direction: "IN" | "OUT" | "NONE";
  platform: string | null;
  subject: string | null;
  body: string | null;
  outcome: string | null;
  url: string | null;
  classification: string | null;
  occurredAt: string;
  meta: Record<string, unknown>;
};

const TYPE_META: Record<TimelineItem["type"], { label: string; icon: LucideIcon; tone: string }> = {
  EMAIL: { label: "Email", icon: Mail, tone: "bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  CALL: { label: "Call", icon: PhoneCall, tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  LOOM: { label: "Loom", icon: Video, tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
  DM: { label: "DM", icon: MessageCircle, tone: "bg-pink-500/10 text-pink-600 dark:text-pink-400" },
  NOTE: { label: "Note", icon: StickyNote, tone: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  STAGE_CHANGE: { label: "Stage", icon: ArrowRightLeft, tone: "bg-muted text-muted-foreground" },
  MEETING: { label: "Meeting", icon: CalendarClock, tone: "bg-orange-500/10 text-orange-600 dark:text-orange-400" },
};

const CLASS_LABEL: Record<string, string> = {
  INTERESTED: "Interested",
  MEETING_REQUEST: "Meeting request",
  QUESTION: "Question",
  NOT_NOW: "Not now",
  NOT_INTERESTED: "Not interested",
  UNSUBSCRIBE: "Unsubscribe",
  OUT_OF_OFFICE: "Out of office",
};

function title(i: TimelineItem, tz: string) {
  const dir = i.direction === "IN" ? "received" : i.direction === "OUT" ? "sent" : "";
  switch (i.type) {
    case "EMAIL":
      return i.direction === "IN" ? "Reply received" : "Email sent";
    case "DM":
      return `${socialMeta(i.platform).label} DM ${dir}`;
    case "CALL":
      return i.outcome ? `Call · ${i.outcome}` : "Call";
    case "LOOM":
      return "Loom video sent";
    case "MEETING":
      return [
        "Meeting",
        i.meta.startsAt ? formatDate(String(i.meta.startsAt), tz, true) : null,
        typeof i.meta.location === "string" ? i.meta.location : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "STAGE_CHANGE":
      return `Stage: ${i.outcome}`;
    default:
      return "Note";
  }
}

function Entry({ item, timezone }: { item: TimelineItem; timezone: string }) {
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const meta = TYPE_META[item.type];
  const Icon = meta.icon;
  const long = (item.body?.length ?? 0) > 280 || (item.body?.split("\n").length ?? 0) > 5;
  const DirIcon = item.direction === "IN" ? ArrowDownLeft : item.direction === "OUT" ? ArrowUpRight : null;

  return (
    <li className="group relative flex gap-3 pb-6 last:pb-0">
      <span className="absolute top-8 bottom-0 left-4 w-px bg-border group-last:hidden" aria-hidden />
      <span className={cn("relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full", meta.tone)}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium">{title(item, timezone)}</span>
          {DirIcon && (
            <Badge variant="outline" className="gap-0.5 px-1.5">
              <DirIcon /> {item.direction === "IN" ? "In" : "Out"}
            </Badge>
          )}
          {item.classification && <Badge variant="secondary">{CLASS_LABEL[item.classification] ?? item.classification}</Badge>}
          <time className="text-xs text-muted-foreground" dateTime={item.occurredAt} title={formatDate(item.occurredAt, timezone, true)}>
            {relativeTime(item.occurredAt)}
          </time>
          <div className="ml-auto flex gap-0.5 transition-opacity focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100">
            {item.body && <CopyButton text={item.body} size="icon-sm" variant="ghost" label="Copy text" />}
            {item.type !== "STAGE_CHANGE" && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Delete entry"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  toastResult(await deleteInteraction(item.id));
                  setDeleting(false);
                }}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        </div>
        {item.subject && <p className="mt-1 text-sm font-medium">{item.subject}</p>}
        {item.body && (
          <div className="mt-1">
            <p className={cn("text-sm whitespace-pre-wrap text-muted-foreground", !expanded && long && "line-clamp-5")}>{item.body}</p>
            {long && (
              <button className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary" onClick={() => setExpanded((e) => !e)}>
                {expanded ? "Show less" : "Show more"} <ChevronDown className={cn("size-3", expanded && "rotate-180")} />
              </button>
            )}
          </div>
        )}
        {safeHref(item.url) && (
          <a href={safeHref(item.url)!} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline">
            {item.url!.replace(/^https?:\/\//, "").slice(0, 60)} <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </li>
  );
}

const FILTERS = [
  { key: "all", label: "All" },
  { key: "EMAIL", label: "Email" },
  { key: "CALL", label: "Calls" },
  { key: "DM", label: "DMs" },
  { key: "LOOM", label: "Loom" },
  { key: "MEETING", label: "Meetings" },
  { key: "NOTE", label: "Notes" },
] as const;

export function Timeline({ items, timezone, compact = false }: { items: TimelineItem[]; timezone: string; compact?: boolean }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const visible = filter === "all" ? items : items.filter((i) => i.type === filter);

  if (!items.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No activity yet. Log your first touch above.</p>;
  }

  return (
    <div className="grid gap-4">
      {!compact && (
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium",
                filter === f.key ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      {visible.length ? (
        <ol>
          {visible.map((i) => (
            <Entry key={i.id} item={i} timezone={timezone} />
          ))}
        </ol>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">Nothing of this type yet.</p>
      )}
    </div>
  );
}
