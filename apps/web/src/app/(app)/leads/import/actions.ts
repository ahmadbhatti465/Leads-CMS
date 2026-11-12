"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma, type Prisma, type SocialPlatform } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { mergeLead, type ExistingLead, type LeadDraft } from "@/lib/leads/import";
import { domainOf, firstNameOf, normalizeCountry, normalizeEmail, normalizePhone, normalizeUrl } from "@/lib/leads/normalize";
import { addInteraction, addMissingSocials } from "@/lib/leads/service";
import { publicMessage } from "@/lib/errors";
import { getSettings, requireUserId } from "@/lib/session";
import { rescoreLeads } from "@/lib/rescore";
import { emitSoon, leadSummary, transaction } from "@/lib/integrations";

/** Looks up existing leads that share any email, phone or website domain with the file. */
export async function findExistingMatches(keys: {
  emails: string[];
  phones: string[];
  domains: string[];
}): Promise<ExistingLead[]> {
  const userId = await requireUserId();
  const list = z.array(z.string().max(320)).max(50_000);
  const emails = list.parse(keys.emails);
  const phones = list.parse(keys.phones);
  const domains = list.parse(keys.domains);
  if (!emails.length && !phones.length && !domains.length) return [];
  return prisma.lead.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        ...(emails.length ? [{ email: { in: emails } }] : []),
        ...(phones.length ? [{ phone: { in: phones } }] : []),
        ...(domains.length ? [{ websiteDomain: { in: domains } }] : []),
      ],
    },
    select: { id: true, name: true, email: true, phone: true, websiteDomain: true },
  });
}

const str = (max: number) => z.string().max(max).nullable();
const draftSchema = z.object({
  name: z.string().trim().min(1).max(200),
  firstName: str(100),
  company: str(200),
  email: str(320),
  phone: str(50),
  website: str(500),
  websiteDomain: str(255),
  country: str(60),
  city: str(100),
  niche: str(100),
  source: str(100),
  notes: str(5000),
  problemFound: str(5000),
  socials: z.partialRecord(z.enum(["INSTAGRAM", "FACEBOOK", "LINKEDIN", "X", "TIKTOK", "YOUTUBE", "OTHER"]), z.string().max(500)),
  custom: z.record(z.string().max(64), z.string().max(2000)),
});

const chunkSchema = z.object({
  jobId: z.string().min(1),
  stageId: z.string().nullable(),
  tagIds: z.array(z.string()).max(20),
  items: z
    .array(
      z.object({
        row: z.number().int(),
        draft: draftSchema,
        action: z.enum(["create", "merge", "skip"]),
        mergeInto: z.string().nullable(),
      }),
    )
    .max(500),
});
export type ImportChunk = z.input<typeof chunkSchema>;

/** Never trust the browser: re-run normalization server-side on every field. */
function sanitizeDraft(d: z.infer<typeof draftSchema>, defaultCountry: string): LeadDraft {
  const country = normalizeCountry(d.country);
  const website = normalizeUrl(d.website).value;
  const socials: LeadDraft["socials"] = {};
  for (const [platform, url] of Object.entries(d.socials)) {
    const clean = normalizeUrl(url).value;
    if (clean && platform !== "OTHER") socials[platform as keyof LeadDraft["socials"]] = clean;
  }
  return {
    ...d,
    firstName: d.firstName ?? firstNameOf(d.name),
    email: normalizeEmail(d.email).value,
    phone: normalizePhone(d.phone, country && country.length === 2 ? country : defaultCountry).value,
    website,
    websiteDomain: domainOf(website),
    country,
    socials,
  };
}

const startImportSchema = z.object({
  fileName: z.string().max(1000),
  mapping: z.record(z.string().max(200), z.string().max(200)).refine((m) => Object.keys(m).length <= 500, "Too many columns"),
  total: z.number().int().min(0).max(1_000_000),
});

export async function startImport(fileName: string, mapping: Record<string, string>, total: number): Promise<ActionResult<{ jobId: string }>> {
  const userId = await requireUserId();
  const parsed = startImportSchema.safeParse({ fileName, mapping, total });
  if (!parsed.success) return firstIssue(parsed.error);
  const job = await prisma.importJob.create({
    data: { userId, fileName: parsed.data.fileName.slice(0, 200), mapping: parsed.data.mapping, total: parsed.data.total, status: "RUNNING" },
  });
  return { ok: true, data: { jobId: job.id } };
}

export async function importChunk(
  input: ImportChunk,
): Promise<ActionResult<{ imported: number; merged: number; skipped: number; failed: { row: number; error: string }[] }>> {
  const userId = await requireUserId();
  const parsed = chunkSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { jobId, stageId, tagIds, items } = parsed.data;

  const job = await prisma.importJob.findFirst({ where: { id: jobId, userId, status: "RUNNING" } });
  if (!job) return fail("Import job not found or already finished");
  const settings = await getSettings(userId);

  const [stage, tags, newStage] = await Promise.all([
    stageId ? prisma.pipelineStage.findFirst({ where: { id: stageId, userId } }) : null,
    prisma.tag.findMany({ where: { userId, id: { in: tagIds } }, select: { id: true } }),
    prisma.pipelineStage.findFirst({ where: { userId }, orderBy: { order: "asc" } }),
  ]);
  const targetStageId = stage?.id ?? newStage?.id ?? null;

  let imported = 0;
  let merged = 0;
  let skipped = 0;
  const failed: { row: number; error: string }[] = [];

  for (const item of items) {
    if (item.action === "skip") {
      skipped++;
      continue;
    }
    const draft = sanitizeDraft(item.draft, settings.defaultCountry);
    try {
      await transaction(async (tx) => {
        if (item.action === "merge" && item.mergeInto) {
          const existing = await tx.lead.findFirst({ where: { id: item.mergeInto, userId, deletedAt: null } });
          if (!existing) throw new Error("Lead to merge into no longer exists");
          const update = mergeLead({ ...existing, customValues: (existing.customValues ?? {}) as Record<string, unknown> }, draft);
          if (Object.keys(update).length) {
            await tx.lead.update({ where: { id: existing.id }, data: update as Prisma.LeadUpdateInput });
          }
          await addMissingSocials(tx, existing.id, draft.socials as Partial<Record<SocialPlatform, string>>);
          if (tags.length) {
            await tx.leadTag.createMany({ data: tags.map((t) => ({ leadId: existing.id, tagId: t.id })), skipDuplicates: true });
          }
          merged++;
          return;
        }
        const { socials, custom, ...fields } = draft;
        const lead = await tx.lead.create({
          data: {
            ...fields,
            userId,
            stageId: targetStageId,
            customValues: custom,
            socials: { create: Object.entries(socials).map(([platform, url]) => ({ platform: platform as SocialPlatform, url: url! })) },
            tags: { create: tags.map((t) => ({ tagId: t.id })) },
          },
        });
        await addInteraction(tx, lead.id, { type: "NOTE", direction: "NONE", body: `Imported from ${job.fileName}` });
        emitSoon(userId, "lead.created", { lead: leadSummary(lead), source: `import:${job.fileName}` });
        imported++;
      });
    } catch (err) {
      failed.push({ row: item.row, error: publicMessage(err, "Failed to save", "[import]") });
    }
  }

  await prisma.importJob.update({
    where: { id: jobId },
    data: {
      imported: { increment: imported },
      merged: { increment: merged },
      duplicates: { increment: skipped },
      errorCount: { increment: failed.length },
    },
  });
  return { ok: true, data: { imported, merged, skipped, failed } };
}

export async function finishImport(jobId: string, errors: { row: number; error: string }[]): Promise<ActionResult> {
  const userId = await requireUserId();
  const list = z.array(z.object({ row: z.number(), error: z.string().max(500) })).max(50_000).parse(errors);
  await prisma.importJob.updateMany({
    where: { id: jobId, userId },
    data: { status: "DONE", errors: list.slice(0, 5000), errorCount: list.length },
  });
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  revalidatePath("/");
  await rescoreLeads({ userId });
  return { ok: true };
}

// ───────────── Mapping presets ─────────────

export async function savePreset(name: string, mapping: Record<string, string>): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  const parsed = z
    .object({ name: z.string().trim().min(1, "Name the preset").max(60), mapping: z.record(z.string().max(200), z.string().max(80)) })
    .safeParse({ name, mapping });
  if (!parsed.success) return firstIssue(parsed.error);
  const preset = await prisma.importMappingPreset.upsert({
    where: { userId_name: { userId, name: parsed.data.name } },
    update: { mapping: parsed.data.mapping },
    create: { userId, ...parsed.data },
  });
  return { ok: true, message: "Preset saved", data: { id: preset.id } };
}

export async function deletePreset(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  await prisma.importMappingPreset.deleteMany({ where: { id, userId } });
  return { ok: true, message: "Preset deleted" };
}
