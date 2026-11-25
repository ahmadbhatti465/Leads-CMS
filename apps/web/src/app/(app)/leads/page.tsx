import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Upload } from "lucide-react";
import { col } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Button } from "@/components/ui/button";
import { buildLeadOrderBy, leadListFilter, parseLeadFilters } from "@/lib/leads/query";
import { stagesById, tagsByLead } from "@/lib/leads/relations";
import { getSettings, requireUserId } from "@/lib/session";
import { LeadsTable, type LeadRow } from "./leads-table";

export const metadata: Metadata = { title: "Leads" };

const PAGE_SIZE = 50;

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const params = await searchParams;
  const filters = parseLeadFilters(params);
  const where = await leadListFilter(userId, filters, settings.timezone);
  const page = filters.page ?? 1;

  const [total, leads, stageMap, tags, niches, countries] = await Promise.all([
    col.leads().countDocuments(where),
    col
      .leads()
      .find(where)
      .sort(buildLeadOrderBy(filters))
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .toArray(),
    stagesById(userId),
    col.tags().find({ userId }).sort({ name: 1 }).toArray(),
    col.leads().distinct("niche", { userId, deletedAt: null, niche: { $ne: null } }),
    col.leads().distinct("country", { userId, deletedAt: null, country: { $ne: null } }),
  ]);
  // Past the last page (e.g. its leads were just deleted): show the last page that has leads.
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > lastPage) {
    const next = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
    if (lastPage > 1) next.set("page", String(lastPage));
    else next.delete("page");
    redirect(`/leads${next.size ? `?${next}` : ""}`);
  }
  const filtered = (["q", "stage", "tag", "niche", "country", "contacted", "followUp"] as const).some((k) => filters[k]);
  const leadTags = await tagsByLead(leads.map((l) => l._id));
  const stages = [...stageMap.values()].sort((a, b) => a.order - b.order);
  const option = (o: { _id: string; name: string; color: string }) => ({ id: o._id, name: o.name, color: o.color });

  const rows: LeadRow[] = leads.map((l) => {
    const stage = l.stageId ? stageMap.get(l.stageId) : undefined;
    return {
      id: l._id,
      name: l.name,
      company: l.company,
      email: l.email,
      phone: l.phone,
      website: l.website,
      websiteDomain: l.websiteDomain,
      niche: l.niche,
      country: l.country,
      city: l.city,
      lastContactedAt: l.lastContactedAt?.toISOString() ?? null,
      nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
      stage: stage ? option(stage) : null,
      tags: (leadTags.get(l._id) ?? []).map(option),
    };
  });

  return (
    <>
      <PageHeader
        title="Leads"
        description={`${total} lead${total === 1 ? "" : "s"}${filtered ? " matching filters" : ""}`}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/leads/import">
                <Upload /> Import
              </Link>
            </Button>
            <Button asChild>
              <Link href="/leads/new">
                <Plus /> Add lead
              </Link>
            </Button>
          </>
        }
      />
      <LeadsTable
        rows={rows}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        timezone={settings.timezone}
        stages={stages.map(option)}
        tags={tags.map(option)}
        niches={(niches as string[]).sort((a, b) => a.localeCompare(b))}
        countries={(countries as string[]).sort((a, b) => a.localeCompare(b))}
      />
    </>
  );
}
