import "server-only";
import { prisma } from "@leadflow/db";
import { toDateInput } from "@/lib/time";
import type { LeadFormInput } from "./schemas";

const PLATFORM_KEY = {
  INSTAGRAM: "instagram",
  FACEBOOK: "facebook",
  LINKEDIN: "linkedin",
  X: "x",
  TIKTOK: "tiktok",
  YOUTUBE: "youtube",
} as const;

export const EMPTY_LEAD_FORM: LeadFormInput = {
  name: "",
  firstName: "",
  company: "",
  email: "",
  phone: "",
  website: "",
  instagram: "",
  facebook: "",
  linkedin: "",
  x: "",
  tiktok: "",
  youtube: "",
  country: "",
  city: "",
  niche: "",
  source: "",
  notes: "",
  problemFound: "",
  dealValue: "",
  stageId: "",
  nextFollowUpAt: "",
  custom: {},
};

/** Loads stages and custom fields used by the lead form. */
export async function loadLeadFormOptions(userId: string) {
  const [stages, customFields] = await Promise.all([
    prisma.pipelineStage.findMany({ where: { userId }, orderBy: { order: "asc" }, select: { id: true, name: true } }),
    prisma.customField.findMany({ where: { userId }, orderBy: { label: "asc" }, select: { key: true, label: true, type: true, options: true } }),
  ]);
  return { stages, customFields };
}

/** Converts a lead row into form defaults. */
export async function leadFormDefaults(userId: string, leadId: string, tz: string): Promise<LeadFormInput | null> {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, userId, deletedAt: null }, include: { socials: true } });
  if (!lead) return null;
  const values: LeadFormInput = {
    ...EMPTY_LEAD_FORM,
    name: lead.name,
    firstName: lead.firstName ?? "",
    company: lead.company ?? "",
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    website: lead.website ?? "",
    country: lead.country ?? "",
    city: lead.city ?? "",
    niche: lead.niche ?? "",
    source: lead.source ?? "",
    notes: lead.notes ?? "",
    problemFound: lead.problemFound ?? "",
    dealValue: lead.dealValue ? Number(lead.dealValue) : "",
    stageId: lead.stageId ?? "",
    nextFollowUpAt: lead.nextFollowUpAt ? toDateInput(lead.nextFollowUpAt, tz) : "",
    custom: Object.fromEntries(Object.entries((lead.customValues ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")])),
  };
  for (const s of lead.socials) {
    if (s.platform in PLATFORM_KEY) values[PLATFORM_KEY[s.platform as keyof typeof PLATFORM_KEY]] = s.url;
  }
  return values;
}
