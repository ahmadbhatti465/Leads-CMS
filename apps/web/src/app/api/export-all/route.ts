import { NextResponse } from "next/server";
import { prisma } from "@leadflow/db";
import { getUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * "Export all data": everything you've entered in LeadFlow as one JSON file.
 * Secrets (password hash, API keys, Telegram token) are never included.
 */
export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const leadWhere = { lead: { userId } };
  const [user, settings, stages, tags, customFields, leads, interactions, scripts, audits, socialAudits, templates, sequences, enrollments, tasks, meetings, deals, dnc, notifications, aiUsage] =
    await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, name: true, createdAt: true } }),
      prisma.settings.findUnique({ where: { userId }, omit: { telegramTokenEnc: true, youtubeApiKeyEnc: true, webhookSecretEnc: true, integrationTokenHash: true } }),
      prisma.pipelineStage.findMany({ where: { userId } }),
      prisma.tag.findMany({ where: { userId } }),
      prisma.customField.findMany({ where: { userId } }),
      prisma.lead.findMany({ where: { userId }, include: { socials: true, tags: { select: { tagId: true } } } }),
      prisma.interaction.findMany({ where: leadWhere }),
      prisma.script.findMany({ where: leadWhere }),
      prisma.audit.findMany({ where: leadWhere }),
      prisma.socialAudit.findMany({ where: leadWhere }),
      prisma.template.findMany({ where: { userId } }),
      prisma.sequence.findMany({ where: { userId }, include: { steps: true } }),
      prisma.sequenceEnrollment.findMany({ where: leadWhere }),
      prisma.task.findMany({ where: { userId } }),
      prisma.meeting.findMany({ where: leadWhere }),
      prisma.deal.findMany({ where: leadWhere }),
      prisma.doNotContact.findMany({ where: { userId } }),
      prisma.notification.findMany({ where: { userId } }),
      prisma.aiUsageLog.findMany({ where: { userId } }),
    ]);

  const body = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: "LeadFlow",
      version: 1,
      user,
      settings,
      stages,
      tags,
      customFields,
      leads,
      interactions,
      scripts,
      audits,
      socialAudits,
      templates,
      sequences,
      enrollments,
      tasks,
      meetings,
      deals,
      doNotContact: dnc,
      notifications,
      aiUsage,
    },
    null,
    2,
  );
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="leadflow-export-${date}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
