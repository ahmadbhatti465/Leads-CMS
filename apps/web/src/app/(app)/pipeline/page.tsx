import type { Metadata } from "next";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import { col } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Button } from "@/components/ui/button";
import { tagsByLead } from "@/lib/leads/relations";
import { getSettings, requireUserId } from "@/lib/session";
import { KanbanBoard, type BoardLead } from "./kanban-board";

export const metadata: Metadata = { title: "Pipeline" };

const PER_STAGE = 200;

export default async function PipelinePage() {
  const userId = await requireUserId();
  const { timezone } = await getSettings(userId);
  const stages = (await col.stages().find({ userId }).sort({ order: 1 }).toArray()).map((s) => ({
    id: s._id,
    name: s.name,
    color: s.color,
    isWon: s.isWon,
    isLost: s.isLost,
  }));

  const perStage = await Promise.all(
    stages.map(async (s) => {
      const where = { userId, deletedAt: null, stageId: s.id };
      const [count, sum, leads] = await Promise.all([
        col.leads().countDocuments(where),
        col
          .leads()
          .aggregate<{ total: number }>([{ $match: where }, { $group: { _id: null, total: { $sum: "$dealValue" } } }])
          .toArray(),
        col.leads().find(where).sort({ stageOrder: 1, createdAt: -1 }).limit(PER_STAGE).toArray(),
      ]);
      return { stageId: s.id, count, value: Number(sum[0]?.total ?? 0), leads };
    }),
  );
  const leadTags = await tagsByLead(perStage.flatMap((p) => p.leads.map((l) => l._id)));

  const leads: BoardLead[] = perStage.flatMap((p) =>
    p.leads.map((l) => ({
      id: l._id,
      stageId: p.stageId,
      name: l.name,
      subtitle: [l.company !== l.name ? l.company : null, l.websiteDomain ?? l.niche].filter(Boolean).join(" · "),
      stageOrder: l.stageOrder,
      nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
      dealValue: l.dealValue ? Number(l.dealValue) : null,
      tags: (leadTags.get(l._id) ?? []).map((t) => ({ id: t._id, name: t.name, color: t.color })),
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
