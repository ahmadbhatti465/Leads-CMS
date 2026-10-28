import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { getSettings, requireUserId } from "@/lib/session";
import { valuesForLead } from "@/lib/templates";
import { TemplateLibrary } from "./template-library";

export const metadata: Metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const userId = await requireUserId();
  const [templates, settings, sampleLeads] = await Promise.all([
    prisma.template.findMany({ where: { userId }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    getSettings(userId),
    prisma.lead.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ problemFound: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: 25,
      include: { audits: { where: { status: "DONE" }, orderBy: { createdAt: "desc" }, take: 1, select: { hook: true } } },
    }),
  ]);

  return (
    <>
      <PageHeader
        title="Templates"
        description="Reusable messages with {variables}. Filling a template is free — no AI involved."
      />
      <TemplateLibrary
        templates={templates.map((t) => ({
          id: t.id,
          name: t.name,
          kind: t.kind,
          subject: t.subject ?? "",
          body: t.body,
          language: t.language as "en" | "ur" | "roman_ur",
          isActive: t.isActive,
        }))}
        samples={sampleLeads.map((l) => ({ id: l.id, name: l.name, values: valuesForLead(l, settings, l.audits[0]?.hook) }))}
      />
    </>
  );
}
