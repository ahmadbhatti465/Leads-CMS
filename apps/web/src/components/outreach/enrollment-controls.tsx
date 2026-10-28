"use client";

import { useTransition } from "react";
import Link from "next/link";
import { Pause, Play, Square } from "lucide-react";
import { updateEnrollment } from "@/app/(app)/sequences/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toastResult } from "@/lib/toast-result";

type Props = { enrollment: { id: string; sequenceId: string; name: string; status: string; reason: string | null } };

export function EnrollmentControls({ enrollment: e }: Props) {
  const [pending, startTransition] = useTransition();
  const act = (action: "pause" | "resume" | "stop") => startTransition(async () => void toastResult(await updateEnrollment(e.id, action)));
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <div className="min-w-0">
        <Link href={`/sequences/${e.sequenceId}`} className="truncate hover:underline">
          {e.name}
        </Link>
        {e.reason && <p className="text-xs text-muted-foreground">{e.reason}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Badge variant={e.status === "ACTIVE" ? "success" : "warning"}>{e.status.toLowerCase()}</Badge>
        {e.status === "ACTIVE" ? (
          <Button size="icon-sm" variant="ghost" aria-label="Pause sequence" disabled={pending} onClick={() => act("pause")}>
            <Pause />
          </Button>
        ) : (
          <Button size="icon-sm" variant="ghost" aria-label="Resume sequence" disabled={pending} onClick={() => act("resume")}>
            <Play />
          </Button>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Stop sequence" disabled={pending} onClick={() => act("stop")}>
          <Square />
        </Button>
      </div>
    </div>
  );
}
