import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { requireUserId } from "@/lib/session";
import { StagesEditor } from "./stages-editor";

export const metadata: Metadata = { title: "Pipeline stages" };

export default async function PipelineSettingsPage() {
  const userId = await requireUserId();
  const stages = await prisma.pipelineStage.findMany({
    where: { userId },
    orderBy: { order: "asc" },
    select: { id: true, key: true, name: true, color: true, isWon: true, isLost: true, _count: { select: { leads: { where: { deletedAt: null } } } } },
  });
  return (
    <StagesEditor
      initial={stages.map(({ _count, ...s }) => ({ ...s, leadCount: _count.leads }))}
    />
  );
}
