import type { Metadata } from "next";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { getSettings, requireUserId } from "@/lib/session";
import { ImportWizard } from "./import-wizard";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportPage() {
  const userId = await requireUserId();
  const [settings, customFields, presets, stages, tags] = await Promise.all([
    getSettings(userId),
    prisma.customField.findMany({ where: { userId }, orderBy: { label: "asc" }, select: { key: true, label: true } }),
    prisma.importMappingPreset.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true, mapping: true } }),
    prisma.pipelineStage.findMany({ where: { userId }, orderBy: { order: "asc" }, select: { id: true, name: true } }),
    prisma.tag.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true, color: true } }),
  ]);

  return (
    <>
      <PageHeader
        title="Import leads"
        description="Upload a CSV or Excel file, map the columns, and review duplicates before anything is saved."
      />
      <ImportWizard
        defaultCountry={settings.defaultCountry}
        customFields={customFields}
        presets={presets.map((p) => ({ ...p, mapping: p.mapping as Record<string, string> }))}
        stages={stages}
        tags={tags}
      />
    </>
  );
}
