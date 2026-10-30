import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Upload } from "lucide-react";
import { prisma } from "@leadflow/db";
import { PageHeader } from "@/components/app-shell/shell";
import { Button } from "@/components/ui/button";
import { buildLeadOrderBy, buildLeadWhere, parseLeadFilters } from "@/lib/leads/query";
import { getSettings, requireUserId } from "@/lib/session";
import { LeadsTable, type LeadRow } from "./leads-table";
import { SERVICES } from "@/lib/services";

export const metadata: Metadata = { title: "Leads" };

const PAGE_SIZE = 50;

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  const userId = await requireUserId();
  const settings = await getSettings(userId);
  const filters = parseLeadFilters(await searchParams);
  const where = buildLeadWhere(userId, filters, settings.timezone);
  const page = filters.page ?? 1;

  const [total, leads, stages, tags, niches, countries, sequences] = await Promise.all([
    prisma.lead.count({ where }),
    prisma.lead.findMany({
      where,
      orderBy: buildLeadOrderBy(filters),
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        company: true,
        email: true,
        phone: true,
        website: true,
        websiteDomain: true,
        niche: true,
        country: true,
        city: true,
        score: true,
        scoreReason: true,
        needs: true,
        lastContactedAt: true,
        nextFollowUpAt: true,
        createdAt: true,
        stage: { select: { id: true, name: true, color: true } },
        tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
      },
    }),
    prisma.pipelineStage.findMany({ where: { userId }, orderBy: { order: "asc" }, select: { id: true, name: true, color: true } }),
    prisma.tag.findMany({ where: { userId }, orderBy: { name: "asc" }, select: { id: true, name: true, color: true } }),
    prisma.lead.findMany({
      where: { userId, deletedAt: null, niche: { not: null } },
      distinct: ["niche"],
      select: { niche: true },
      orderBy: { niche: "asc" },
    }),
    prisma.lead.findMany({
      where: { userId, deletedAt: null, country: { not: null } },
      distinct: ["country"],
      select: { country: true },
      orderBy: { country: "asc" },
    }),
    prisma.sequence.findMany({ where: { userId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  const rows: LeadRow[] = leads.map((l) => ({
    ...l,
    lastContactedAt: l.lastContactedAt?.toISOString() ?? null,
    nextFollowUpAt: l.nextFollowUpAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    tags: l.tags.map((t) => t.tag),
    needs: l.needs.filter((n) => !settings.offeredServices.length || settings.offeredServices.includes(n)),
  }));

  return (
    <>
      <PageHeader
        title="Leads"
        description={`${total} lead${total === 1 ? "" : "s"}${Object.keys(filters).some((k) => k !== "page" && filters[k as keyof typeof filters] !== undefined) ? " matching filters" : ""}`}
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
        stages={stages}
        tags={tags}
        niches={niches.map((n) => n.niche!)}
        countries={countries.map((c) => c.country!)}
        services={SERVICES.filter((sv) => !settings.offeredServices.length || settings.offeredServices.includes(sv.key))}
        sequences={sequences}
      />
    </>
  );
}
