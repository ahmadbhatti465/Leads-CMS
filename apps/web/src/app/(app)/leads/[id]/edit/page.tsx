import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app-shell/shell";
import { LeadForm } from "@/components/leads/lead-form";
import { leadFormDefaults, loadLeadFormOptions } from "@/lib/leads/form-data";
import { getSettings, requireUserId } from "@/lib/session";

export const metadata: Metadata = { title: "Edit lead" };

export default async function EditLeadPage({ params }: PageProps<"/leads/[id]/edit">) {
  const { id } = await params;
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const [defaults, { stages, customFields }] = await Promise.all([
    leadFormDefaults(userId, id, settings.timezone),
    loadLeadFormOptions(userId),
  ]);
  if (!defaults) notFound();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={`Edit ${defaults.name}`} />
      <LeadForm leadId={id} defaults={defaults} stages={stages} customFields={customFields} />
    </div>
  );
}
