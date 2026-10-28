import type { Metadata } from "next";
import { PageHeader } from "@/components/app-shell/shell";
import { LeadForm } from "@/components/leads/lead-form";
import { EMPTY_LEAD_FORM, loadLeadFormOptions } from "@/lib/leads/form-data";
import { requireUserId } from "@/lib/session";

export const metadata: Metadata = { title: "Add lead" };

export default async function NewLeadPage() {
  const userId = await requireUserId();
  const { stages, customFields } = await loadLeadFormOptions(userId);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Add lead" />
      <LeadForm leadId={null} defaults={{ ...EMPTY_LEAD_FORM, stageId: stages[0]?.id ?? "" }} stages={stages} customFields={customFields} />
    </div>
  );
}
