import type { Metadata } from "next";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Button } from "@/components/ui/button";
import { getSettings, requireUserId } from "@/lib/session";
import { KanbanBoard, type BoardLead } from "./kanban-board";

export const metadata: Metadata = { title: "Pipeline" };

const PER_STAGE = 200;

export default async function PipelinePage() {
  const userId = await requireUserId();
  const { timezone } = await getSettings(userId);
  const stages = await prisma.pipelineStage.findMany({
    where: { userId },
    orderBy: { order: "asc" },
    select: { id: true, name: true, color: true, isWon: true, isLost: true },
  });

  const perStage = await Promise.all(
    stages.map(async (s) => {
      const where = { userId, deletedAt: null, stageId: s.id };
      const [count, value, leads] = await Promise.all([
        prisma.lead.count({ where }),
        prisma.lead.aggregate({ where, _sum: { dealValue: true } }),
        prisma.lead.findMany({
          where,
          orderBy: [{ stageOrder: "asc" }, { createdAt: "desc" }],
          take: PER_STAGE,
          select: {
            id: true,
            name: true,
            company: true,
            websiteDomain: true,
            niche: true,
            score: true,
            stageOrder: true,
            nextFollowUpAt: true,
            dealValue: true,
            tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
          },
        }),
      ]);
      return { stageId: s.id, count, value: Number(value._sum.dealValue ?? 0), leads };
    }),
  );

  const leads: BoardLead[] = perStage.flatMap((p) =>
    p.leads.map((l) => ({
      id: l.id,
      stageId: p.stageId,
      name: l.name,
      subtitle: [l.company !== l.name ? l.company : null, l.websiteDomain ?? l.niche].filter(Boolean).join(" · "),
      score: l.score,
      stageOrder: l.stageOrder,
      nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
      dealValue: l.dealValue ? Number(l.dealValue) : null,
      tags: l.tags.map((t) => t.tag),
    })),
  );

  return (
    <>
      <PageHeader
        title="Pipeline"
        description="Drag leads between stages. Every move is logged on the lead's timeline."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/settings/pipeline">
              <Settings2 /> Edit stages
            </Link>
          </Button>
        }
      />
      <KanbanBoard
        stages={stages.map((s) => {
          const p = perStage.find((x) => x.stageId === s.id)!;
          return { ...s, count: p.count, value: p.value };
        })}
        initialLeads={leads}
        timezone={timezone}
      />
    </>
  );
}
