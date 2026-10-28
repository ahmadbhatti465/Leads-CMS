"use server";

import { prisma } from "@leadflow/db";
import { requireUserId } from "@/lib/session";

/** Finds the "reply to …" task the classifier just created, so the dialog can complete it directly. */
export async function replyTaskFor(interactionId: string) {
  const userId = await requireUserId();
  const interaction = await prisma.interaction.findFirst({ where: { id: interactionId, lead: { userId } }, select: { leadId: true } });
  if (!interaction) return null;
  const task = await prisma.task.findFirst({
    where: { userId, leadId: interaction.leadId, type: "FOLLOWUP", status: "OPEN", draft: { path: ["source"], equals: "reply" } },
    orderBy: { createdAt: "desc" },
  });
  const draft = (task?.draft ?? {}) as { subject?: string | null };
  return { leadId: interaction.leadId, taskId: task?.id, subject: draft.subject ?? undefined };
}
