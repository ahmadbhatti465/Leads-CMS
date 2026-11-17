import "server-only";
import { col, newId, newInteraction, stamp, type Direction, type InteractionType, type SocialPlatform } from "@leadflow/db";
import { SOCIAL_FIELDS } from "./fields";
import { domainOf, firstNameOf, normalizeCountry, normalizeEmail, normalizePhone, normalizeUrl } from "./normalize";
import type { LeadFormValues } from "./schemas";

/** Normalizes the manual lead form into DB columns. Returns field errors for bad email/phone/URLs. */
export function leadDataFromForm(v: LeadFormValues, defaultCountry: string) {
  const errors: Record<string, string> = {};
  const email = normalizeEmail(v.email);
  if (email.error) errors.email = "Invalid email";
  const country = normalizeCountry(v.country);
  const phone = normalizePhone(v.phone, country && country.length === 2 ? country : defaultCountry);
  if (phone.error) errors.phone = "Couldn't understand this phone number";
  const website = normalizeUrl(v.website);
  if (website.error) errors.website = "Invalid website URL";

  const socials: Partial<Record<SocialPlatform, string>> = {};
  for (const [key, platform] of Object.entries(SOCIAL_FIELDS)) {
    const raw = v[key as keyof typeof SOCIAL_FIELDS];
    if (!raw) continue;
    const url = normalizeUrl(raw);
    if (url.value) socials[platform] = url.value;
    else errors[key] = "Invalid URL";
  }

  const data = {
    name: v.name,
    firstName: v.firstName || firstNameOf(v.name),
    company: v.company || null,
    email: email.value,
    phone: phone.value,
    website: website.value,
    websiteDomain: domainOf(website.value),
    country,
    city: v.city || null,
    niche: v.niche || null,
    source: v.source || null,
    notes: v.notes || null,
    problemFound: v.problemFound || null,
    dealValue: v.dealValue === "" ? null : v.dealValue,
    customValues: Object.fromEntries(Object.entries(v.custom).filter(([, val]) => val.trim() !== "")),
  };
  return { data, socials, errors };
}

/** Replaces a lead's social links with the given set. */
export async function syncSocials(leadId: string, socials: Partial<Record<SocialPlatform, string>>) {
  const platforms = Object.keys(socials) as SocialPlatform[];
  await col.socials().deleteMany({ leadId, platform: { $nin: platforms } });
  for (const platform of platforms) {
    const now = new Date();
    await col.socials().updateOne(
      { leadId, platform },
      { $set: { url: socials[platform]!, updatedAt: now }, $setOnInsert: { _id: newId(), leadId, platform, createdAt: now } },
      { upsert: true },
    );
  }
}

/** Adds social links the lead doesn't have yet (used by import merges). */
export async function addMissingSocials(leadId: string, socials: Partial<Record<SocialPlatform, string>>) {
  for (const [platform, url] of Object.entries(socials) as [SocialPlatform, string][]) {
    await col.socials().updateOne({ leadId, platform }, { $setOnInsert: { ...stamp(), leadId, platform, url } }, { upsert: true });
  }
}

/** Throws if the lead doesn't belong to the user (or is deleted). */
export async function assertLeadOwner(userId: string, leadId: string) {
  const lead = await col.leads().findOne({ _id: leadId, userId, deletedAt: null }, { projection: { stageId: 1 } });
  if (!lead) throw new Error("Lead not found");
  return lead;
}

/** Moves a lead to a stage and records the change on its timeline. */
export async function changeStage(userId: string, leadId: string, toStageId: string | null, reason?: string) {
  const lead = await col.leads().findOne({ _id: leadId, userId }, { projection: { stageId: 1 } });
  if (!lead) throw new Error("Lead not found");
  if ((lead.stageId ?? null) === toStageId) return false;
  const [from, to] = await Promise.all([
    lead.stageId ? col.stages().findOne({ _id: lead.stageId }, { projection: { name: 1 } }) : null,
    toStageId ? col.stages().findOne({ _id: toStageId, userId }, { projection: { name: 1 } }) : null,
  ]);
  if (toStageId && !to) throw new Error("Unknown stage");
  // Only the request that actually moves the lead writes the timeline entry.
  const moved = await col.leads().updateOne({ _id: leadId, stageId: lead.stageId ?? null }, { $set: { stageId: toStageId, updatedAt: new Date() } });
  if (!moved.modifiedCount) return false;
  await col.interactions().insertOne(
    newInteraction({ leadId, type: "STAGE_CHANGE", outcome: `${from?.name ?? "No stage"} → ${to?.name ?? "No stage"}`, body: reason ?? null }),
  );
  return true;
}

/** Moves a lead to the stage with this key (e.g. "contacted") unless it's already further along. */
export async function advanceStageTo(userId: string, leadId: string, key: string) {
  const [lead, target] = await Promise.all([
    col.leads().findOne({ _id: leadId, userId }, { projection: { stageId: 1 } }),
    col.stages().findOne({ userId, key }),
  ]);
  if (!lead || !target) return;
  const current = lead.stageId ? await col.stages().findOne({ _id: lead.stageId }) : null;
  if (current && (current.order >= target.order || current.isWon || current.isLost)) return;
  await changeStage(userId, leadId, target._id);
}

export type NewInteraction = {
  type: InteractionType;
  direction: Direction;
  subject?: string | null;
  body?: string | null;
  outcome?: string | null;
  platform?: string | null;
  url?: string | null;
  occurredAt?: Date;
  meta?: Record<string, unknown>;
};

/** Records an interaction and keeps lastContactedAt in sync for outbound touches. */
export async function addInteraction(leadId: string, i: NewInteraction) {
  const row = newInteraction({ leadId, ...i, occurredAt: i.occurredAt ?? new Date() });
  await col.interactions().insertOne(row);
  if (i.direction === "OUT" && ["EMAIL", "CALL", "LOOM", "DM"].includes(i.type)) {
    await col.leads().updateOne(
      { _id: leadId, $or: [{ lastContactedAt: null }, { lastContactedAt: { $lt: row.occurredAt } }] },
      { $set: { lastContactedAt: row.occurredAt } },
    );
  }
  return row;
}
