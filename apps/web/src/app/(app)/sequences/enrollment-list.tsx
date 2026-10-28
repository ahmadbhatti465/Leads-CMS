"use client";

import { useTransition } from "react";
import Link from "next/link";
import { Pause, Play, Square } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toastResult } from "@/lib/toast-result";
import { updateEnrollment } from "./actions";

type Enrollment = {
  id: string;
  leadId: string;
  leadName: string;
  company: string | null;
  status: "ACTIVE" | "PAUSED" | "COMPLETED" | "STOPPED";
  currentStep: number;
  next: string | null;
  reason: string | null;
};

const VARIANT = { ACTIVE: "success", PAUSED: "warning", COMPLETED: "secondary", STOPPED: "outline" } as const;

export function EnrollmentList({ enrollments, totalSteps }: { sequenceId: string; enrollments: Enrollment[]; totalSteps: number }) {
  const [pending, startTransition] = useTransition();
  const act = (id: string, action: "pause" | "resume" | "stop") => startTransition(async () => void toastResult(await updateEnrollment(id, action)));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leads in this sequence ({enrollments.length})</CardTitle>
        <CardDescription>Add leads from the Leads table (select → “Add to sequence”) or from a lead’s page.</CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {enrollments.map((e) => (
          <div key={e.id} className="flex items-start justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <Link href={`/leads/${e.leadId}`} className="text-sm font-medium hover:underline">
                {e.leadName}
              </Link>
              <p className="text-xs text-muted-foreground">
                Step {Math.min(e.currentStep + 1, totalSteps)}/{totalSteps}
                {e.next && e.status === "ACTIVE" ? ` · next ${e.next}` : ""}
                {e.reason ? ` · ${e.reason}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Badge variant={VARIANT[e.status]}>{e.status.toLowerCase()}</Badge>
              {e.status === "ACTIVE" && (
                <Button size="icon-sm" variant="ghost" aria-label="Pause" disabled={pending} onClick={() => act(e.id, "pause")}>
                  <Pause />
                </Button>
              )}
              {e.status === "PAUSED" && (
                <Button size="icon-sm" variant="ghost" aria-label="Resume" disabled={pending} onClick={() => act(e.id, "resume")}>
                  <Play />
                </Button>
              )}
              {(e.status === "ACTIVE" || e.status === "PAUSED") && (
                <Button size="icon-sm" variant="ghost" aria-label="Stop" disabled={pending} onClick={() => act(e.id, "stop")}>
                  <Square />
                </Button>
              )}
            </div>
          </div>
        ))}
        {enrollments.length === 0 && <p className="py-4 text-sm text-muted-foreground">No leads yet.</p>}
      </CardContent>
    </Card>
  );
}
