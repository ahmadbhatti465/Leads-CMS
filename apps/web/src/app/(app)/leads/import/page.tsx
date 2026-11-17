import type { Metadata } from "next";
import { col } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { getSettings, requireUserId } from "@/lib/session";
import { ImportWizard } from "./import-wizard";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportPage() {
  const userId = await requireUserId();
  const [settings, customFields, presets, stages, tags] = await Promise.all([
    getSettings(userId),
    col.customFields().find({ userId }).sort({ label: 1 }).toArray().then((l) => l.map((f) => ({ key: f.key, label: f.label }))),
    col.importPresets().find({ userId }).sort({ name: 1 }).toArray().then((l) => l.map((p) => ({ id: p._id, name: p.name, mapping: p.mapping }))),
    col.stages().find({ userId }).sort({ order: 1 }).toArray().then((l) => l.map((s) => ({ id: s._id, name: s.name }))),
    col.tags().find({ userId }).sort({ name: 1 }).toArray().then((l) => l.map((t) => ({ id: t._id, name: t.name, color: t.color }))),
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
