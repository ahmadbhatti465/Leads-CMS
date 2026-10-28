"use client";

import { AlertCircle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/** Marks a button that costs AI tokens. */
export function AiBadge({ className }: { className?: string }) {
  return (
    <span
      title="Uses AI (your API key)"
      className={cn("inline-flex items-center gap-0.5 rounded bg-primary/10 px-1 py-px text-[10px] font-semibold text-primary uppercase", className)}
    >
      <Sparkles className="size-2.5" /> AI
    </span>
  );
}

/** Live progress lines from an agent run, plus the error (if any). */
export function ProgressLog({ running, progress, error }: { running: boolean; progress: string[]; error: string | null }) {
  if (!running && !error && progress.length === 0) return null;
  return (
    <div className="grid gap-1 rounded-lg border bg-muted/30 p-3 text-sm" aria-live="polite">
      {progress.map((p, i) => {
        const current = running && i === progress.length - 1;
        return (
          <div key={i} className={cn("flex items-center gap-2", !current && "text-muted-foreground")}>
            {current ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5 text-success" />}
            {p}
          </div>
        );
      })}
      {running && progress.length === 0 && (
        <div className="flex items-center gap-2">
          <Loader2 className="size-3.5 animate-spin" /> Starting…
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" /> {error}
        </div>
      )}
    </div>
  );
}
