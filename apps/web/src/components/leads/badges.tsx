import { cn } from "@/lib/utils";

export function StageBadge({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap">
      <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {name}
    </span>
  );
}

export function TagPill({ name, color, className }: { name: string; color: string; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", className)}
      style={{ backgroundColor: `${color}22`, color }}
    >
      {name}
    </span>
  );
}

export function ScoreBadge({ score, reason }: { score: number; reason?: string | null }) {
  const tone =
    score >= 70
      ? "bg-success/15 text-success"
      : score >= 40
        ? "bg-warning/20 text-amber-700 dark:text-warning"
        : "bg-muted text-muted-foreground";
  return (
    <span
      title={reason ?? undefined}
      className={cn("inline-flex h-6 min-w-9 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums", tone)}
    >
      {score}
    </span>
  );
}
