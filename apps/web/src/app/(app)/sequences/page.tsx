import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUserId } from "@/lib/session";

export const metadata: Metadata = { title: "Sequences" };

const CHANNEL_SHORT: Record<string, string> = { EMAIL: "Email", CALL: "Call", LOOM: "Loom", DM: "DM" };

export default async function SequencesPage() {
  const userId = await requireUserId();
  const sequences = await prisma.sequence.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: { steps: { orderBy: { order: "asc" } }, enrollments: { select: { status: true, leadId: true } } },
  });
  // Reply rate per sequence = enrolled leads with any inbound message after enrollment / enrolled.
  const replied = await prisma.sequenceEnrollment.groupBy({
    by: ["sequenceId"],
    where: { sequence: { userId }, lead: { interactions: { some: { direction: "IN" } } } },
    _count: true,
  });

  return (
    <>
      <PageHeader
        title="Sequences"
        description="Multi-step, multi-channel follow-up plans. Each step becomes a task on your Today page — you send it yourself."
        actions={
          <Button asChild>
            <Link href="/sequences/new">
              <Plus /> New sequence
            </Link>
          </Button>
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {sequences.map((s) => {
          const count = (st: string) => s.enrollments.filter((e) => e.status === st).length;
          const total = s.enrollments.length;
          const replies = replied.find((r) => r.sequenceId === s.id)?._count ?? 0;
          return (
            <Link key={s.id} href={`/sequences/${s.id}`} className="block">
              <Card className="h-full transition-colors hover:border-primary/40">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {s.name} {!s.isActive && <Badge variant="outline">Paused</Badge>}
                  </CardTitle>
                  {s.description && <CardDescription>{s.description}</CardDescription>}
                </CardHeader>
                <CardContent className="grid gap-3">
                  <div className="flex flex-wrap gap-1">
                    {s.steps.map((st) => (
                      <span key={st.id} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px]">
                        D{st.dayOffset} {CHANNEL_SHORT[st.channel]}
                        {st.mode === "AI" ? " ✨" : st.templateBId ? " A/B" : ""}
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center text-xs">
                    <div>
                      <p className="text-lg font-semibold tabular-nums">{count("ACTIVE")}</p>
                      <p className="text-muted-foreground">active</p>
                    </div>
                    <div>
                      <p className="text-lg font-semibold tabular-nums">{count("PAUSED")}</p>
                      <p className="text-muted-foreground">paused</p>
                    </div>
                    <div>
                      <p className="text-lg font-semibold tabular-nums">{count("COMPLETED")}</p>
                      <p className="text-muted-foreground">done</p>
                    </div>
                    <div>
                      <p className="text-lg font-semibold tabular-nums">{total ? Math.round((replies / total) * 100) : 0}%</p>
                      <p className="text-muted-foreground">replied</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Link>
          );
        })}
        {sequences.length === 0 && (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground md:col-span-2 xl:col-span-3">
            No sequences yet.{" "}
            <Link href="/sequences/new" className="font-medium text-primary hover:underline">
              Create one
            </Link>{" "}
            — it starts from a proven 5-step plan you can edit.
          </p>
        )}
      </div>
    </>
  );
}
