import "server-only";
import { col } from "@leadflow/db";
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
    col.stages().find({ userId }).sort({ order: 1 }).toArray(),
    col.customFields().find({ userId }).sort({ label: 1 }).toArray(),
  ]);
  return {
    stages: stages.map((s) => ({ id: s._id, name: s.name })),
    customFields: customFields.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options ?? [] })),
  };
}

/** Converts a lead row into form defaults. */
export async function leadFormDefaults(userId: string, leadId: string, tz: string): Promise<LeadFormInput | null> {
  const lead = await col.leads().findOne({ _id: leadId, userId, deletedAt: null });
  if (!lead) return null;
  const socials = await col.socials().find({ leadId }).toArray();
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
    dealValue: lead.dealValue != null ? Number(lead.dealValue) : "",
    stageId: lead.stageId ?? "",
    nextFollowUpAt: lead.nextFollowUpAt ? toDateInput(lead.nextFollowUpAt, tz) : "",
    custom: Object.fromEntries(Object.entries((lead.customValues ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")])),
  };
  for (const s of socials) {
    if (s.platform in PLATFORM_KEY) values[PLATFORM_KEY[s.platform as keyof typeof PLATFORM_KEY]] = s.url;
  }
  return values;
}
