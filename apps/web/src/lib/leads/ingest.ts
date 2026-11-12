/**
 * Adds leads coming from integrations (n8n, scripts). Uses the same cleanup, validation and
 * duplicate detection as CSV import, so leads from any source look the same.
 */
import { prisma, type Prisma, type SocialPlatform } from "@leadflow/db";
import { emitSoon, leadSummary } from "@/lib/integrations";
import { LEAD_FIELDS, type ColumnMapping } from "./fields";
import { dedupeKeys, findDuplicates, mapRow, mergeLead, type ExistingLead } from "./import";

export type IngestOptions = {
  onDuplicate: "skip" | "merge" | "create";
  stageKey?: string;
  tags?: string[];
  defaultSource?: string;
};

export type IngestResult = {
  index: number;
  status: "created" | "merged" | "skipped" | "invalid";
  leadId?: string;
  matchedBy?: string[];
  warnings: string[];
  error?: string;
};

// The API accepts the same field names as the import mapping (name, email, website, instagram…).
const IDENTITY_MAPPING: ColumnMapping = Object.fromEntries(LEAD_FIELDS.map((f) => [f.key, f.key]));

export async function ingestLeads(userId: string, raw: Record<string, unknown>[], opts: IngestOptions) {
  const settings = await prisma.settings.findUnique({ where: { userId }, select: { defaultCountry: true } });
  const rows = raw.map((r, i) => {
    const custom = (r.custom && typeof r.custom === "object" ? r.custom : {}) as Record<string, unknown>;
    const mapping: ColumnMapping = { ...IDENTITY_MAPPING, ...Object.fromEntries(Object.keys(custom).map((k) => [`custom.${k}`, `custom:${k}` as const])) };
    const flat = { ...r, ...Object.fromEntries(Object.entries(custom).map(([k, v]) => [`custom.${k}`, v])) };
    return mapRow(flat, mapping, i, settings?.defaultCountry ?? "PK");
  });

  // Existing leads that share an email, phone or website domain with the batch.
  const keys = rows.flatMap((r) => (r.draft ? dedupeKeys(r.draft) : []));
  const by = (reason: string) => keys.filter(([k]) => k === reason).map(([, v]) => v);
  const existing: ExistingLead[] = keys.length
    ? await prisma.lead.findMany({
        where: {
          userId,
          deletedAt: null,
          OR: [{ email: { in: by("email") } }, { phone: { in: by("phone") } }, { websiteDomain: { in: by("domain") } }],
        },
        select: { id: true, name: true, email: true, phone: true, websiteDomain: true },
      })
    : [];
  const dups = findDuplicates(rows, existing);

  const [stage, firstStage, tags] = await Promise.all([
    opts.stageKey ? prisma.pipelineStage.findUnique({ where: { userId_key: { userId, key: opts.stageKey } } }) : null,
    prisma.pipelineStage.findFirst({ where: { userId }, orderBy: { order: "asc" } }),
    Promise.all(
      (opts.tags ?? []).slice(0, 10).map((name) =>
        prisma.tag.upsert({ where: { userId_name: { userId, name } }, update: {}, create: { userId, name } }),
      ),
    ),
  ]);

  const results: IngestResult[] = [];
  for (const r of rows) {
    if (!r.draft) {
      results.push({ index: r.row, status: "invalid", warnings: r.warnings, error: r.errors.join("; ") });
      continue;
    }
    const draft = { ...r.draft, source: r.draft.source ?? opts.defaultSource ?? "API" };
    const match = dups.get(r.row);
    const action = match ? opts.onDuplicate : "create";

    if (match && action === "skip") {
      results.push({
        index: r.row,
        status: "skipped",
        leadId: match.kind === "existing" ? match.leadId : undefined,
        matchedBy: match.reasons,
        warnings: r.warnings,
      });
      continue;
    }

    try {
      if (match?.kind === "existing" && action === "merge") {
        const lead = await prisma.lead.findUniqueOrThrow({ where: { id: match.leadId } });
        const update = mergeLead({ ...lead, customValues: (lead.customValues ?? {}) as Record<string, unknown> }, draft);
        await prisma.$transaction(async (tx) => {
          if (Object.keys(update).length) await tx.lead.update({ where: { id: lead.id }, data: update as Prisma.LeadUpdateInput });
          for (const [platform, url] of Object.entries(draft.socials) as [SocialPlatform, string][]) {
            await tx.leadSocial.upsert({ where: { leadId_platform: { leadId: lead.id, platform } }, update: {}, create: { leadId: lead.id, platform, url } });
          }
          if (tags.length) await tx.leadTag.createMany({ data: tags.map((t) => ({ leadId: lead.id, tagId: t.id })), skipDuplicates: true });
        });
        results.push({ index: r.row, status: "merged", leadId: lead.id, matchedBy: match.reasons, warnings: r.warnings });
        continue;
      }

      const { socials, custom, ...fields } = draft;
      const lead = await prisma.lead.create({
        data: {
          ...fields,
          userId,
          stageId: stage?.id ?? firstStage?.id ?? null,
          customValues: custom as Prisma.InputJsonValue,
          socials: { create: Object.entries(socials).map(([platform, url]) => ({ platform: platform as SocialPlatform, url: url! })) },
          tags: { create: tags.map((t) => ({ tagId: t.id })) },
          interactions: { create: { type: "NOTE", direction: "NONE", body: `Added via integration (${draft.source})` } },
        },
      });
      emitSoon(userId, "lead.created", { lead: leadSummary(lead), source: draft.source });
      results.push({ index: r.row, status: "created", leadId: lead.id, matchedBy: match?.reasons, warnings: r.warnings });
    } catch (err) {
      console.error("[ingest] row", r.row, err);
      results.push({ index: r.row, status: "invalid", warnings: r.warnings, error: "Couldn't save this lead (see the LeadFlow server log)." });
    }
  }

  const count = (s: IngestResult["status"]) => results.filter((x) => x.status === s).length;
  return { created: count("created"), merged: count("merged"), skipped: count("skipped"), invalid: count("invalid"), results };
}
