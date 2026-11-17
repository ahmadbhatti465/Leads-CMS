import { z } from "zod";
import { col, escapeRegex, type LeadDoc } from "@leadflow/db";
import type { Filter, Sort } from "mongodb";
import { startOfDayInTz } from "@/lib/time";

export const SORTABLE = ["name", "company", "createdAt", "lastContactedAt", "nextFollowUpAt", "niche", "country"] as const;

const one = z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.string().trim().optional());

export const leadFiltersSchema = z.object({
  q: one,
  stage: one,
  tag: one,
  niche: one,
  country: one,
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

/** Case-insensitive "contains" / "equals" for the search box and filters. */
const contains = (q: string) => ({ $regex: escapeRegex(q), $options: "i" });
const equalsIgnoreCase = (v: string) => ({ $regex: `^${escapeRegex(v)}$`, $options: "i" });

/**
 * Builds the MongoDB filter for the leads list. Day boundaries use the user's timezone.
 * Tags live in their own collection, so a tag filter needs the ids of the leads with that tag
 * (`tagLeadIds`, see `leadListFilter`).
 */
export function buildLeadWhere(
  userId: string,
  f: LeadFilters,
  tz = "UTC",
  now = new Date(),
  tagLeadIds?: string[],
): Filter<LeadDoc> {
  const and: Filter<LeadDoc>[] = [{ userId, deletedAt: null }];

  if (f.q) {
    const q = f.q;
    const digits = q.replace(/\D/g, "");
    and.push({
      $or: [
        { name: contains(q) },
        { company: contains(q) },
        { email: contains(q) },
        { website: contains(q) },
        { city: contains(q) },
        { niche: contains(q) },
        ...(digits.length >= 4 ? [{ phone: contains(digits.slice(-9)) }] : []),
      ],
    });
  }
  if (f.stage) and.push({ stageId: f.stage });
  if (f.tag) and.push({ _id: { $in: tagLeadIds ?? [] } });
  if (f.niche) and.push({ niche: equalsIgnoreCase(f.niche) });
  if (f.country) and.push({ country: equalsIgnoreCase(f.country) });

  if (f.contacted === "7d") and.push({ lastContactedAt: { $gte: new Date(now.getTime() - 7 * DAY) } });
  if (f.contacted === "30d") and.push({ lastContactedAt: { $gte: new Date(now.getTime() - 30 * DAY) } });
  if (f.contacted === "never") and.push({ lastContactedAt: null });
  if (f.contacted === "stale") and.push({ lastContactedAt: { $lt: new Date(now.getTime() - 30 * DAY) } });

  const startOfDay = startOfDayInTz(now, tz);
  const endOfDay = new Date(startOfDay.getTime() + DAY);
  if (f.followUp === "overdue") and.push({ nextFollowUpAt: { $lt: startOfDay } });
  if (f.followUp === "today") and.push({ nextFollowUpAt: { $gte: startOfDay, $lt: endOfDay } });
  if (f.followUp === "week") and.push({ nextFollowUpAt: { $gte: startOfDay, $lt: new Date(startOfDay.getTime() + 7 * DAY) } });
  if (f.followUp === "none") and.push({ nextFollowUpAt: null });

  return { $and: and };
}

/** buildLeadWhere plus the tag lookup it needs. */
export async function leadListFilter(userId: string, f: LeadFilters, tz: string): Promise<Filter<LeadDoc>> {
  const tagLeadIds = f.tag ? (await col.leadTags().find({ tagId: f.tag }, { projection: { leadId: 1 } }).toArray()).map((t) => t.leadId) : undefined;
  return buildLeadWhere(userId, f, tz, new Date(), tagLeadIds);
}

export function buildLeadOrderBy(f: LeadFilters): Sort {
  const field = f.sort ?? "createdAt";
  const dir = f.dir ?? (field === "name" || field === "company" ? "asc" : "desc");
  // MongoDB sorts empty values first when ascending.
  return { [field]: dir === "asc" ? 1 : -1, _id: 1 };
}
