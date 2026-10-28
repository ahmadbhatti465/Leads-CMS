"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { classifyReply } from "@/app/(app)/tasks/actions";
import { replyTaskFor } from "@/app/(app)/tasks/reply-actions";
import { AiBadge } from "@/components/ai/ai-ui";
import { Composer } from "@/components/outreach/composer";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ClassifyOutcome } from "@/lib/ai/followup";
import { REPLY_LABEL_TEXT } from "@/lib/replies";

type State = { status: "loading" } | { status: "done"; outcome: ClassifyOutcome | null; message?: string } | { status: "error"; error: string };

const TONE: Record<string, "success" | "warning" | "destructive" | "secondary"> = {
  INTERESTED: "success",
  MEETING_REQUEST: "success",
  QUESTION: "secondary",
  NOT_NOW: "warning",
  OUT_OF_OFFICE: "secondary",
  NOT_INTERESTED: "destructive",
  UNSUBSCRIBE: "destructive",
};

/** Runs the reply classifier right after a reply is pasted and shows what was done automatically. */
export function ReplyClassifier({ interactionId, onClose }: { interactionId: string; onClose: () => void }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    classifyReply(interactionId).then((res) => {
      if (!alive) return;
      if (!res.ok) setState({ status: "error", error: res.error });
      else setState({ status: "done", outcome: res.data, message: res.message });
    });
    return () => {
      alive = false;
    };
  }, [interactionId]);

  // Nothing to show without an AI key — close quietly after the toast from logging.
  useEffect(() => {
    if (state.status === "done" && !state.outcome) onClose();
  }, [state, onClose]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Reply analysis <AiBadge />
          </DialogTitle>
          <DialogDescription>Their sequence was paused as soon as you pasted the reply.</DialogDescription>
        </DialogHeader>

        {state.status === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading the reply…
          </p>
        )}
        {state.status === "error" && <p className="text-sm text-destructive">{state.error}</p>}

        {state.status === "done" && state.outcome && (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={TONE[state.outcome.label] ?? "secondary"}>{REPLY_LABEL_TEXT[state.outcome.label]}</Badge>
              <span className="text-sm">{state.outcome.summary}</span>
            </div>
            {state.outcome.actions.length > 0 && (
              <ul className="grid gap-1 text-sm">
                {state.outcome.actions.map((a) => (
                  <li key={a} className="flex items-center gap-2 text-muted-foreground">
                    <CheckCircle2 className="size-4 text-success" /> {a}
                  </li>
                ))}
              </ul>
            )}
            {state.outcome.suggestedResponse && (
              <div className="rounded-lg border p-4">
                <p className="mb-3 text-sm font-medium">Suggested reply</p>
                <p className="mb-3 text-xs text-muted-foreground">
                  Also saved as a task on your Today page — mark it as sent here or there.
                </p>
                <ReplyComposer interactionId={interactionId} body={state.outcome.suggestedResponse} onDone={onClose} />
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReplyComposer({ interactionId, body, onDone }: { interactionId: string; body: string; onDone: () => void }) {
  const [ctx, setCtx] = useState<{ leadId: string; taskId?: string; subject?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    replyTaskFor(interactionId).then((r) => alive && setCtx(r));
    return () => {
      alive = false;
    };
  }, [interactionId]);
  if (!ctx) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  return (
    <Composer leadId={ctx.leadId} channel="email" subjects={ctx.subject ? [ctx.subject] : []} body={body} taskId={ctx.taskId} onDone={onDone} />
  );
}
