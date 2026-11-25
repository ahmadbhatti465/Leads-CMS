"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertTriangle, CalendarClock, Loader2, Mail, MessageCircle, PhoneCall, Reply, StickyNote, Video, type LucideIcon } from "lucide-react";
import { logInteraction } from "@/app/(app)/leads/actions";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { CALL_OUTCOMES, DM_PLATFORMS, type InteractionKind } from "@/lib/leads/schemas";
import { cn } from "@/lib/utils";
import { toastResult } from "@/lib/toast-result";

export const LOG_KINDS: { kind: InteractionKind; label: string; icon: LucideIcon }[] = [
  { kind: "email_sent", label: "Email sent", icon: Mail },
  { kind: "reply", label: "Paste reply", icon: Reply },
  { kind: "call", label: "Call", icon: PhoneCall },
  { kind: "dm", label: "DM", icon: MessageCircle },
  { kind: "loom", label: "Loom sent", icon: Video },
  { kind: "meeting", label: "Meeting", icon: CalendarClock },
  { kind: "note", label: "Note", icon: StickyNote },
];

type Values = {
  subject: string;
  body: string;
  outcome: string;
  platform: string;
  direction: "IN" | "OUT";
  url: string;
  location: string;
  occurredAt: string;
  meetingAt: string;
  nextFollowUpAt: string;
};

const EMPTY: Values = {
  subject: "",
  body: "",
  outcome: CALL_OUTCOMES[0],
  platform: "instagram",
  direction: "OUT",
  url: "",
  location: "",
  occurredAt: "",
  meetingAt: "",
  nextFollowUpAt: "",
};

export function QuickLogDialog({
  leadId,
  open,
  kind,
  onOpenChange,
  onKindChange,
  doNotContact = false,
}: {
  leadId: string;
  doNotContact?: boolean;
  open: boolean;
  kind: InteractionKind;
  onOpenChange: (open: boolean) => void;
  onKindChange: (kind: InteractionKind) => void;
}) {
  const [values, setValues] = useState<Values>(EMPTY);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof Values>(k: K, v: Values[K]) => setValues((s) => ({ ...s, [k]: v }));
  const showFollowUp = ["email_sent", "call", "dm", "loom"].includes(kind);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await logInteraction({
        leadId,
        kind,
        direction: kind === "dm" ? values.direction : undefined,
        subject: values.subject || undefined,
        body: values.body || undefined,
        outcome: kind === "call" ? values.outcome : undefined,
        platform: kind === "dm" ? values.platform : undefined,
        url: kind === "loom" && values.url ? values.url : undefined,
        location: kind === "meeting" && values.location ? values.location : undefined,
        occurredAt: values.occurredAt || undefined,
        meetingAt: values.meetingAt || undefined,
        nextFollowUpAt: showFollowUp && values.nextFollowUpAt ? values.nextFollowUpAt : undefined,
      });
      if (toastResult(res)) {
        setValues(EMPTY);
        onOpenChange(false);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Log to timeline</DialogTitle>
          <DialogDescription>Record what you did outside LeadFlow. Nothing is sent from here.</DialogDescription>
        </DialogHeader>
        {doNotContact && <DoNotContactWarning />}
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {LOG_KINDS.map(({ kind: k, label, icon: Icon }) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === kind}
              onClick={() => onKindChange(k)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium",
                k === kind ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
              )}
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="grid gap-4">
          {kind === "email_sent" && (
            <FormField id="log-subject" label="Subject">
              <Input id="log-subject" value={values.subject} onChange={(e) => set("subject", e.target.value)} />
            </FormField>
          )}
          {kind === "call" && (
            <FormField id="log-outcome" label="Outcome">
              <NativeSelect id="log-outcome" value={values.outcome} onChange={(e) => set("outcome", e.target.value)}>
                {CALL_OUTCOMES.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          {kind === "dm" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="log-platform" label="Platform">
                <NativeSelect id="log-platform" value={values.platform} onChange={(e) => set("platform", e.target.value)}>
                  {DM_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField id="log-direction" label="Direction">
                <NativeSelect id="log-direction" value={values.direction} onChange={(e) => set("direction", e.target.value as "IN" | "OUT")}>
                  <option value="OUT">I sent it</option>
                  <option value="IN">They sent it</option>
                </NativeSelect>
              </FormField>
            </div>
          )}
          {kind === "loom" && (
            <FormField id="log-url" label="Loom link *">
              <Input
                id="log-url"
                type="url"
                placeholder="https://www.loom.com/share/…"
                value={values.url}
                onChange={(e) => set("url", e.target.value)}
              />
            </FormField>
          )}
          {kind === "meeting" && (
            <FormField id="log-location" label="Meeting link or location">
              <Input
                id="log-location"
                placeholder="https://meet.google.com/… or their office"
                value={values.location}
                onChange={(e) => set("location", e.target.value)}
              />
            </FormField>
          )}
          {kind === "meeting" && (
            <FormField id="log-meeting" label="Date & time *">
              <Input id="log-meeting" type="datetime-local" value={values.meetingAt} onChange={(e) => set("meetingAt", e.target.value)} />
            </FormField>
          )}
          <FormField
            id="log-body"
            label={
              {
                email_sent: "Email body (exactly what you sent)",
                reply: "Their reply *",
                call: "Call notes",
                dm: "Message",
                loom: "Script used / notes",
                meeting: "Agenda / notes",
                note: "Note *",
              }[kind]
            }
          >
            <Textarea
              id="log-body"
              rows={kind === "reply" || kind === "email_sent" ? 8 : 4}
              value={values.body}
              onChange={(e) => set("body", e.target.value)}
              autoFocus
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            {kind !== "meeting" && (
              <FormField id="log-when" label="When" hint="Leave empty for now">
                <Input id="log-when" type="datetime-local" value={values.occurredAt} onChange={(e) => set("occurredAt", e.target.value)} />
              </FormField>
            )}
            {showFollowUp && (
              <FormField id="log-followup" label="Next follow-up" hint="Optional">
                <Input id="log-followup" type="date" value={values.nextFollowUpAt} onChange={(e) => set("nextFollowUpAt", e.target.value)} />
              </FormField>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Save to timeline
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Quick-log buttons + keyboard shortcut: press L anywhere on the lead page to open the log dialog. */
export function QuickLogBar({ leadId, doNotContact = false }: { leadId: string; doNotContact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<InteractionKind>("note");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      if (!open && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {LOG_KINDS.map(({ kind: k, label, icon: Icon }) => (
          <Button
            key={k}
            size="sm"
            variant="outline"
            onClick={() => {
              setKind(k);
              setOpen(true);
            }}
          >
            <Icon /> {label}
          </Button>
        ))}
        <span className="hidden items-center text-xs text-muted-foreground lg:inline-flex">
          Press <kbd className="mx-1 rounded border bg-muted px-1.5 font-mono">L</kbd> to log
        </span>
      </div>
      <QuickLogDialog
        leadId={leadId}
        doNotContact={doNotContact}
        open={open}
        kind={kind}
        onOpenChange={setOpen}
        onKindChange={setKind}
      />
    </>
  );
}

export function DoNotContactWarning() {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      This lead is on your do-not-contact list (Settings → Do not contact).
    </p>
  );
}
