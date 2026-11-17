"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { col, isDuplicateKey, newLead, stamp, type LeadDoc, type SocialPlatform } from "@leadflow/db";
import { fail, firstIssue, type ActionResult } from "@/lib/action-result";
import { mergeLead, type ExistingLead, type LeadDraft } from "@/lib/leads/import";
import { domainOf, firstNameOf, normalizeCountry, normalizeEmail, normalizePhone, normalizeUrl } from "@/lib/leads/normalize";
import { addInteraction, addMissingSocials } from "@/lib/leads/service";
import { publicMessage } from "@/lib/errors";
import { idSchema, isId, pickCustomValues } from "@/lib/ids";
import { getSettings, requireUserId } from "@/lib/session";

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
  const found = await col
    .leads()
    .find(
      {
        userId,
        deletedAt: null,
        $or: [
          ...(emails.length ? [{ email: { $in: emails } }] : []),
          ...(phones.length ? [{ phone: { $in: phones } }] : []),
          ...(domains.length ? [{ websiteDomain: { $in: domains } }] : []),
        ],
      },
      { projection: { name: 1, email: 1, phone: 1, websiteDomain: 1 } },
    )
    .toArray();
  return found.map((l) => ({ id: l._id, name: l.name, email: l.email, phone: l.phone, websiteDomain: l.websiteDomain }));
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
  jobId: idSchema,
  stageId: idSchema.nullable(),
  tagIds: z.array(idSchema).max(20),
  items: z
    .array(
      z.object({
        row: z.number().int(),
        draft: draftSchema,
        action: z.enum(["create", "merge", "skip"]),
        mergeInto: idSchema.nullable(),
      }),
    )
    .max(500),
});
export type ImportChunk = z.input<typeof chunkSchema>;

/** Links tags to a lead; links it already has are skipped (the unique index rejects them). */
async function linkTags(leadId: string, tagIds: string[]) {
  if (!tagIds.length) return;
  try {
    await col.leadTags().insertMany(
      tagIds.map((tagId) => ({ _id: stamp()._id, leadId, tagId, createdAt: new Date() })),
      { ordered: false },
    );
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
  }
}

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
  const job = {
    ...stamp(),
    userId,
    fileName: parsed.data.fileName.slice(0, 200),
    mapping: parsed.data.mapping,
    total: parsed.data.total,
    status: "RUNNING" as const,
    imported: 0,
    merged: 0,
    duplicates: 0,
    errorCount: 0,
    errors: [],
  };
  await col.importJobs().insertOne(job);
  return { ok: true, data: { jobId: job._id } };
}

export async function importChunk(
  input: ImportChunk,
): Promise<ActionResult<{ imported: number; merged: number; skipped: number; failed: { row: number; error: string }[] }>> {
  const userId = await requireUserId();
  const parsed = chunkSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const { jobId, stageId, tagIds, items } = parsed.data;

  const job = await col.importJobs().findOne({ _id: jobId, userId, status: "RUNNING" });
  if (!job) return fail("Import job not found or already finished");
  const settings = await getSettings(userId);
  // Only values of defined custom fields are stored (keys become MongoDB field names).
  const fieldKeys = (await col.customFields().find({ userId }, { projection: { key: 1 } }).toArray()).map((f) => f.key);

  const [stage, tags, newStage] = await Promise.all([
    stageId ? col.stages().findOne({ _id: stageId, userId }) : null,
    col.tags().find({ userId, _id: { $in: tagIds } }, { projection: { _id: 1 } }).toArray(),
    col.stages().findOne({ userId }, { sort: { order: 1 } }),
  ]);
  const targetStageId = stage?._id ?? newStage?._id ?? null;
  const tagIdList = tags.map((t) => t._id);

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
    draft.custom = pickCustomValues(draft.custom, fieldKeys);
    try {
      if (item.action === "merge" && item.mergeInto) {
        const existing = await col.leads().findOne({ _id: item.mergeInto, userId, deletedAt: null });
        if (!existing) throw new Error("Lead to merge into no longer exists");
        const update = mergeLead({ ...existing, customValues: existing.customValues ?? {} }, draft);
        if (Object.keys(update).length) {
          await col.leads().updateOne({ _id: existing._id }, { $set: { ...(update as Partial<LeadDoc>), updatedAt: new Date() } });
        }
        await addMissingSocials(existing._id, draft.socials as Partial<Record<SocialPlatform, string>>);
        await linkTags(existing._id, tagIdList);
        merged++;
        continue;
      }
      const { socials, custom, ...fields } = draft;
      const lead = newLead({ ...fields, userId, stageId: targetStageId, customValues: custom });
      await col.leads().insertOne(lead);
      const socialDocs = (Object.entries(socials) as [SocialPlatform, string][]).map(([platform, url]) => ({ ...stamp(), leadId: lead._id, platform, url }));
      if (socialDocs.length) await col.socials().insertMany(socialDocs);
      await linkTags(lead._id, tagIdList);
      await addInteraction(lead._id, { type: "NOTE", direction: "NONE", body: `Imported from ${job.fileName}` });
      imported++;
    } catch (err) {
      failed.push({ row: item.row, error: publicMessage(err, "Failed to save", "[import]") });
    }
  }

  await col.importJobs().updateOne(
    { _id: jobId },
    { $inc: { imported, merged, duplicates: skipped, errorCount: failed.length }, $set: { updatedAt: new Date() } },
  );
  return { ok: true, data: { imported, merged, skipped, failed } };
}

export async function finishImport(jobId: string, errors: { row: number; error: string }[]): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(jobId)) return fail("Import job not found");
  const list = z.array(z.object({ row: z.number(), error: z.string().max(500) })).max(50_000).parse(errors);
  await col
    .importJobs()
    .updateOne({ _id: jobId, userId }, { $set: { status: "DONE", errors: list.slice(0, 5000), errorCount: list.length, updatedAt: new Date() } });
  revalidatePath("/leads");
  revalidatePath("/pipeline");
  return { ok: true };
}

// ───────────── Mapping presets ─────────────

export async function savePreset(name: string, mapping: Record<string, string>): Promise<ActionResult<{ id: string }>> {
  const userId = await requireUserId();
  const parsed = z
    .object({ name: z.string().trim().min(1, "Name the preset").max(60), mapping: z.record(z.string().max(200), z.string().max(80)) })
    .safeParse({ name, mapping });
  if (!parsed.success) return firstIssue(parsed.error);
  const now = new Date();
  const { _id, createdAt } = stamp(now);
  const preset = await col
    .importPresets()
    .findOneAndUpdate(
      { userId, name: parsed.data.name },
      { $set: { mapping: parsed.data.mapping, updatedAt: now }, $setOnInsert: { _id, createdAt, userId, name: parsed.data.name } },
      { upsert: true, returnDocument: "after" },
    );
  return { ok: true, message: "Preset saved", data: { id: preset!._id } };
}

export async function deletePreset(id: string): Promise<ActionResult> {
  const userId = await requireUserId();
  if (!isId(id)) return fail("Preset not found");
  await col.importPresets().deleteOne({ _id: id, userId });
  return { ok: true, message: "Preset deleted" };
}
