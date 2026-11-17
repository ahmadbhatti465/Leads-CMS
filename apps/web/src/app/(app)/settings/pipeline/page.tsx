import type { Metadata } from "next";
import { col } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { StagesEditor } from "./stages-editor";

export const metadata: Metadata = { title: "Pipeline stages" };

export default async function PipelineSettingsPage() {
  const userId = await requireUserId();
  const [stageDocs, counts] = await Promise.all([
    col.stages().find({ userId }).sort({ order: 1 }).toArray(),
    col
      .leads()
      .aggregate<{ _id: string; n: number }>([{ $match: { userId, deletedAt: null } }, { $group: { _id: "$stageId", n: { $sum: 1 } } }])
      .toArray(),
  ]);
  const stages = stageDocs.map((s) => ({
    id: s._id,
    key: s.key,
    name: s.name,
    color: s.color,
    isWon: s.isWon,
    isLost: s.isLost,
    _count: { leads: counts.find((c) => c._id === s._id)?.n ?? 0 },
  }));
  return (
    <StagesEditor
      initial={stages.map(({ _count, ...s }) => ({ ...s, leadCount: _count.leads }))}
    />
  );
}
