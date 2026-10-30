import { z } from "zod";
import type { Prisma } from "@leadflow/db";
import { startOfDayInTz } from "@/lib/time";

export const SORTABLE = ["name", "company", "score", "createdAt", "lastContactedAt", "nextFollowUpAt", "niche", "country"] as const;

const one = z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.string().trim().optional());

export const leadFiltersSchema = z.object({
  q: one,
  stage: one,
  tag: one,
  niche: one,
  country: one,
  need: one,
  minScore: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.coerce.number().int().min(0).max(100).optional()).catch(undefined),
  contacted: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.enum(["7d", "30d", "never", "stale"]).optional()).catch(undefined),
  followUp: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.enum(["overdue", "today", "week", "none"]).optional()).catch(undefined),
  sort: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.enum(SORTABLE).optional()).catch(undefined),
  dir: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.enum(["asc", "desc"]).optional()).catch(undefined),
  page: z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.coerce.number().int().min(1).optional()).catch(undefined),
});
export type LeadFilters = z.infer<typeof leadFiltersSchema>;

export function parseLeadFilters(params: Record<string, string | string[] | undefined>): LeadFilters {
  return leadFiltersSchema.parse(params);
}

const DAY = 86_400_000;

/** Builds the Prisma filter for the leads list. Day boundaries use the user's timezone. */
export function buildLeadWhere(
  userId: string,
  f: LeadFilters,
  tz = "UTC",
  now = new Date(),
): Prisma.LeadWhereInput {
  const and: Prisma.LeadWhereInput[] = [{ userId, deletedAt: null }];

  if (f.q) {
    const q = f.q;
    const digits = q.replace(/\D/g, "");
    and.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { company: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { website: { contains: q, mode: "insensitive" } },
        { city: { contains: q, mode: "insensitive" } },
        { niche: { contains: q, mode: "insensitive" } },
        ...(digits.length >= 4 ? [{ phone: { contains: digits.slice(-9) } }] : []),
      ],
    });
  }
  if (f.stage) and.push({ stageId: f.stage });
  if (f.tag) and.push({ tags: { some: { tagId: f.tag } } });
  if (f.niche) and.push({ niche: { equals: f.niche, mode: "insensitive" } });
  if (f.country) and.push({ country: { equals: f.country, mode: "insensitive" } });
  if (f.need) and.push({ needs: { has: f.need } });
  if (f.minScore !== undefined) and.push({ score: { gte: f.minScore } });

  if (f.contacted === "7d") and.push({ lastContactedAt: { gte: new Date(now.getTime() - 7 * DAY) } });
  if (f.contacted === "30d") and.push({ lastContactedAt: { gte: new Date(now.getTime() - 30 * DAY) } });
  if (f.contacted === "never") and.push({ lastContactedAt: null });
  if (f.contacted === "stale") and.push({ lastContactedAt: { lt: new Date(now.getTime() - 30 * DAY) } });

  const startOfDay = startOfDayInTz(now, tz);
  const endOfDay = new Date(startOfDay.getTime() + DAY);
  if (f.followUp === "overdue") and.push({ nextFollowUpAt: { lt: startOfDay } });
  if (f.followUp === "today") and.push({ nextFollowUpAt: { gte: startOfDay, lt: endOfDay } });
  if (f.followUp === "week") and.push({ nextFollowUpAt: { gte: startOfDay, lt: new Date(startOfDay.getTime() + 7 * DAY) } });
  if (f.followUp === "none") and.push({ nextFollowUpAt: null });

  return { AND: and };
}

export function buildLeadOrderBy(f: LeadFilters): Prisma.LeadOrderByWithRelationInput[] {
  const field = f.sort ?? "createdAt";
  const dir = f.dir ?? (field === "name" || field === "company" ? "asc" : "desc");
  const nullable = ["company", "lastContactedAt", "nextFollowUpAt", "niche", "country"].includes(field);
  return [
    nullable ? { [field]: { sort: dir, nulls: "last" } } : { [field]: dir },
    { id: "asc" },
  ] as Prisma.LeadOrderByWithRelationInput[];
}
