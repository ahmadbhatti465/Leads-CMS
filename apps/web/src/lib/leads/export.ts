import "server-only";
import { prisma, type Prisma } from "@leadflow/db";
import { toCsv } from "./import";

const SOCIAL_COLUMNS = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "X", "TIKTOK", "YOUTUBE"] as const;

/** Builds a CSV of leads (including socials, tags and custom fields) for the given filter. */
export async function exportLeadsCsv(userId: string, where: Prisma.LeadWhereInput): Promise<string> {
  const [leads, customFields] = await Promise.all([
    prisma.lead.findMany({
      where: { AND: [where, { userId, deletedAt: null }] },
      orderBy: { createdAt: "asc" },
      include: {
        stage: { select: { name: true } },
        socials: { select: { platform: true, url: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
      take: 50_000,
    }),
    prisma.customField.findMany({ where: { userId }, orderBy: { label: "asc" } }),
  ]);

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
    "Score",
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
      ...SOCIAL_COLUMNS.map((p) => l.socials.find((s) => s.platform === p)?.url),
      l.country,
      l.city,
      l.niche,
      l.source,
      l.stage?.name,
      l.tags.map((t) => t.tag.name).join(", "),
      l.score,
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
