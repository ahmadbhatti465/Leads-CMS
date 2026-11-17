import "server-only";
import { col, type LeadDoc } from "@leadflow/db";
import type { Filter } from "mongodb";
import { socialsByLead, stagesById, tagsByLead } from "./relations";
import { toCsv } from "./import";

const SOCIAL_COLUMNS = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "X", "TIKTOK", "YOUTUBE"] as const;

/** Builds a CSV of leads (including socials, tags and custom fields) for the given filter. */
export async function exportLeadsCsv(userId: string, where: Filter<LeadDoc>): Promise<string> {
  const [leads, customFields, stages] = await Promise.all([
    col
      .leads()
      .find({ $and: [where, { userId, deletedAt: null }] })
      .sort({ createdAt: 1 })
      .limit(50_000)
      .toArray(),
    col.customFields().find({ userId }).sort({ label: 1 }).toArray(),
    stagesById(userId),
  ]);
  const ids = leads.map((l) => l._id);
  const [socials, tags] = await Promise.all([socialsByLead(ids), tagsByLead(ids)]);

  const header = [
    "Name",
    "First name",
    "Company",
    "Email",
    "Phone",
    "Website",
    ...SOCIAL_COLUMNS.map((p) => (p === "X" ? "X/Twitter" : p.charAt(0) + p.slice(1).toLowerCase())),
    "Country",
    "City",
    "Niche",
    "Source",
    "Stage",
    "Tags",
    "Deal value",
    "Problem found",
    "Notes",
    "Last contacted",
    "Next follow-up",
    "Created",
    ...customFields.map((f) => f.label),
  ];

  const rows = leads.map((l) => {
    const custom = (l.customValues ?? {}) as Record<string, unknown>;
    return [
      l.name,
      l.firstName,
      l.company,
      l.email,
      l.phone,
      l.website,
      ...SOCIAL_COLUMNS.map((p) => socials.get(l._id)?.find((s) => s.platform === p)?.url),
      l.country,
      l.city,
      l.niche,
      l.source,
      (l.stageId && stages.get(l.stageId)?.name) || null,
      (tags.get(l._id) ?? []).map((t) => t.name).join(", "),
      l.dealValue?.toString(),
      l.problemFound,
      l.notes,
      l.lastContactedAt?.toISOString(),
      l.nextFollowUpAt?.toISOString(),
      l.createdAt.toISOString(),
      ...customFields.map((f) => (custom[f.key] == null ? "" : String(custom[f.key]))),
    ];
  });
  return toCsv([header, ...rows]);
}
