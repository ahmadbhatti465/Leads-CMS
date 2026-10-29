import "server-only";
import { prisma, type Prisma, type SocialPlatform, type InteractionType, type Direction } from "@leadflow/db";
import { SOCIAL_FIELDS } from "./fields";
import { domainOf, firstNameOf, normalizeCountry, normalizeEmail, normalizePhone, normalizeUrl } from "./normalize";
import type { LeadFormValues } from "./schemas";
import { emitSoon, leadSummary } from "@/lib/integrations";

type Tx = Prisma.TransactionClient;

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
export async function syncSocials(tx: Tx, leadId: string, socials: Partial<Record<SocialPlatform, string>>) {
  const platforms = Object.keys(socials) as SocialPlatform[];
  await tx.leadSocial.deleteMany({ where: { leadId, platform: { notIn: platforms } } });
  for (const platform of platforms) {
    const url = socials[platform]!;
    await tx.leadSocial.upsert({
      where: { leadId_platform: { leadId, platform } },
      update: { url },
      create: { leadId, platform, url },
    });
  }
}

/** Adds social links the lead doesn't have yet (used by import merges). */
export async function addMissingSocials(tx: Tx, leadId: string, socials: Partial<Record<SocialPlatform, string>>) {
  for (const [platform, url] of Object.entries(socials) as [SocialPlatform, string][]) {
    await tx.leadSocial.upsert({
      where: { leadId_platform: { leadId, platform } },
      update: {},
      create: { leadId, platform, url },
    });
  }
}

/** Throws if the lead doesn't belong to the user (or is deleted). */
export async function assertLeadOwner(userId: string, leadId: string) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, userId, deletedAt: null }, select: { id: true, stageId: true } });
  if (!lead) throw new Error("Lead not found");
  return lead;
}

/** Moves a lead to a stage and records the change on its timeline. */
export async function changeStage(tx: Tx, userId: string, leadId: string, toStageId: string | null, reason?: string) {
  const lead = await tx.lead.findFirstOrThrow({
    where: { id: leadId, userId },
    select: { id: true, name: true, company: true, email: true, phone: true, website: true, niche: true, city: true, country: true, stageId: true, stage: { select: { name: true } } },
  });
  if (lead.stageId === toStageId) return false;
  const to = toStageId
    ? await tx.pipelineStage.findFirstOrThrow({ where: { id: toStageId, userId }, select: { name: true, key: true, isWon: true } })
    : null;
  await tx.lead.update({ where: { id: leadId }, data: { stageId: toStageId } });
  await tx.interaction.create({
    data: {
      leadId,
      type: "STAGE_CHANGE",
      direction: "NONE",
      outcome: `${lead.stage?.name ?? "No stage"} → ${to?.name ?? "No stage"}`,
      body: reason,
    },
  });
  emitSoon(userId, "lead.stage_changed", { lead: leadSummary(lead), from: lead.stage?.name ?? null, to: to?.name ?? null, toKey: to?.key ?? null });
  if (to?.isWon) emitSoon(userId, "lead.won", { lead: leadSummary(lead), stage: to.name });
  return true;
}

/** Moves a lead to the stage with this key (e.g. "contacted") unless it's already further along. */
export async function advanceStageTo(tx: Tx, userId: string, leadId: string, key: string) {
  const [lead, target] = await Promise.all([
    tx.lead.findFirstOrThrow({ where: { id: leadId, userId }, select: { stage: { select: { order: true, isWon: true, isLost: true } } } }),
    tx.pipelineStage.findUnique({ where: { userId_key: { userId, key } } }),
  ]);
  if (!target) return;
  if (lead.stage && (lead.stage.order >= target.order || lead.stage.isWon || lead.stage.isLost)) return;
  await changeStage(tx, userId, leadId, target.id);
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
  meta?: Prisma.InputJsonValue;
};

/** Records an interaction and keeps lastContactedAt in sync for outbound touches. */
export async function addInteraction(tx: Tx, leadId: string, i: NewInteraction) {
  const occurredAt = i.occurredAt ?? new Date();
  const row = await tx.interaction.create({ data: { leadId, ...i, occurredAt } });
  if (i.direction === "OUT" && ["EMAIL", "CALL", "LOOM", "DM"].includes(i.type)) {
    await tx.lead.updateMany({
      where: { id: leadId, OR: [{ lastContactedAt: null }, { lastContactedAt: { lt: occurredAt } }] },
      data: { lastContactedAt: occurredAt },
    });
  }
  return row;
}
