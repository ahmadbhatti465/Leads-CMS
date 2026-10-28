import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { getSettings, requireUserId } from "@/lib/session";
import { formatDate } from "@/lib/time";
import { SequenceBuilder, type StepDraft } from "../sequence-builder";
import { EnrollmentList } from "../enrollment-list";

export const metadata: Metadata = { title: "Sequence" };

export default async function SequencePage({ params }: PageProps<"/sequences/[id]">) {
  const { id } = await params;
  const userId = await requireUserId();
  const settings = await getSettings(userId);

  const templates = await prisma.template.findMany({
    where: { userId },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true, kind: true },
  });

  if (id === "new") {
    const pick = (kind: string, breakup?: boolean) =>
      templates.find((t) => t.kind === kind && (breakup === undefined || /breakup|close your file/i.test(t.name) === breakup))?.id ??
      null;
    // A proven starting point from the brief: email → follow-up → Loom → call → breakup.
    const steps: StepDraft[] = [
      { dayOffset: 0, channel: "EMAIL", mode: pick("COLD_EMAIL") ? "TEMPLATE" : "AI", templateId: pick("COLD_EMAIL"), templateBId: null, instruction: null },
      { dayOffset: 3, channel: "EMAIL", mode: pick("FOLLOWUP_EMAIL", false) ? "TEMPLATE" : "AI", templateId: pick("FOLLOWUP_EMAIL", false), templateBId: null, instruction: null },
      { dayOffset: 5, channel: "LOOM", mode: "AI", templateId: null, templateBId: null, instruction: "Short Loom showing the biggest problem on their site." },
      { dayOffset: 7, channel: "CALL", mode: "AI", templateId: null, templateBId: null, instruction: "Call talking points referencing the Loom." },
      { dayOffset: 14, channel: "EMAIL", mode: pick("FOLLOWUP_EMAIL", true) ? "TEMPLATE" : "AI", templateId: pick("FOLLOWUP_EMAIL", true), templateBId: null, instruction: "Polite breakup email." },
    ];
    return (
      <>
        <PageHeader title="New sequence" />
        <SequenceBuilder id={null} initial={{ name: "Cold outreach — 14 days", description: "", isActive: true, steps }} templates={templates} />
      </>
    );
  }

  const sequence = await prisma.sequence.findFirst({
    where: { id, userId },
    include: {
      steps: { orderBy: { order: "asc" } },
      enrollments: {
        orderBy: { updatedAt: "desc" },
        include: { lead: { select: { id: true, name: true, company: true, deletedAt: true } } },
      },
    },
  });
  if (!sequence) notFound();

  return (
    <>
      <PageHeader title={sequence.name} description={sequence.description ?? undefined} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <SequenceBuilder
          id={sequence.id}
          initial={{
            name: sequence.name,
            description: sequence.description ?? "",
            isActive: sequence.isActive,
            steps: sequence.steps.map((s) => ({
              id: s.id,
              dayOffset: s.dayOffset,
              channel: s.channel,
              mode: s.mode,
              templateId: s.templateId,
              templateBId: s.templateBId,
              instruction: s.instruction,
            })),
          }}
          templates={templates}
        />
        <EnrollmentList
          sequenceId={sequence.id}
          totalSteps={sequence.steps.length}
          enrollments={sequence.enrollments
            .filter((e) => !e.lead.deletedAt)
            .map((e) => ({
              id: e.id,
              leadId: e.lead.id,
              leadName: e.lead.name,
              company: e.lead.company,
              status: e.status,
              currentStep: e.currentStep,
              next: e.nextRunAt ? formatDate(e.nextRunAt, settings.timezone, true) : null,
              reason: e.pausedReason,
            }))}
        />
      </div>
    </>
  );
}
