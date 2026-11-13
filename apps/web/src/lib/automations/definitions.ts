/**
 * The n8n lead finders that can be started from the Automations page (integrations/n8n 01, 05, 06, 07).
 * Plain module: the form renders from `fields`, and the server validates the same `schema` before
 * anything is sent to n8n. Defaults match each workflow's "Search settings (edit me)" node.
 */
import { z } from "zod";

export const OSM_CATEGORIES = {
  restaurant: "Restaurant",
  cafe: "Cafe",
  dentist: "Dental clinic",
  clinic: "Medical clinic",
  gym: "Gym & fitness",
  salon: "Salon & spa",
  lawyer: "Law firm",
  real_estate: "Real estate",
  hotel: "Hotel",
  car_repair: "Auto repair",
  pharmacy: "Pharmacy",
  school: "Education",
  clothes: "Clothing store",
  furniture: "Furniture store",
} as const;

export const FINDER_SERVICES = {
  web: "Web",
  ecommerce: "E-commerce",
  mobile: "Mobile",
  ai: "AI / ML",
  automation: "Automation",
  cloud: "Cloud / DevOps",
  marketing: "Marketing",
  uiux: "UI / UX",
  qa: "QA",
} as const;

export const YC_INDUSTRIES = {
  B2B: "B2B",
  Consumer: "Consumer",
  Fintech: "Fintech",
  Healthcare: "Healthcare",
  Education: "Education",
  Industrials: "Industrials",
  "Real Estate and Construction": "Real estate & construction",
  Government: "Government",
} as const;

const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

/** A regex typed by the user; n8n builds `new RegExp(value, 'i')`, so it must compile. */
const pattern = z
  .string()
  .trim()
  .max(200)
  .refine((v) => {
    try {
      new RegExp(v, "i");
      return true;
    } catch {
      return false;
    }
  }, "That pattern isn't valid. Use words separated by | (e.g. remote|london)");

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

export type FieldSpec =
  | { key: string; label: string; type: "text"; placeholder?: string; hint?: string }
  | { key: string; label: string; type: "number"; min: number; max: number; hint?: string }
  | { key: string; label: string; type: "select"; options: Record<string, string>; hint?: string }
  | { key: string; label: string; type: "switch"; hint?: string }
  | { key: string; label: string; type: "multi"; options: Record<string, string>; hint?: string };

export const AUTOMATIONS = [
  {
    id: "osm",
    workflow: "01",
    title: "Local businesses (OpenStreetMap)",
    description: "Businesses of one kind around a city, from free OpenStreetMap data.",
    tag: "osm",
    schema: z.object({
      city: z.string().trim().min(2, "Enter a city").max(120),
      category: z.enum(keys(OSM_CATEGORIES)),
      radiusKm: int(1, 50),
      limit: int(1, 200),
      onlyWithWebsite: z.boolean(),
    }),
    defaults: { city: "Lahore, Pakistan", category: "restaurant", radiusKm: 15, limit: 50, onlyWithWebsite: true },
    fields: [
      { key: "city", label: "City", type: "text", placeholder: "e.g. Lahore, Pakistan" },
      { key: "category", label: "Kind of business", type: "select", options: OSM_CATEGORIES },
      { key: "radiusKm", label: "Radius (km)", type: "number", min: 1, max: 50 },
      { key: "limit", label: "Max leads", type: "number", min: 1, max: 200 },
      { key: "onlyWithWebsite", label: "Only businesses with a website", type: "switch", hint: "Off also adds ones with only a phone or social page, as website prospects" },
    ],
  },
  {
    id: "hn-hiring",
    workflow: "05",
    title: "Companies hiring (HN “Who is hiring?”)",
    description: "Companies in this month's Hacker News hiring thread looking for roles you can do for them.",
    tag: "hn-hiring",
    schema: z.object({
      services: z.array(z.enum(keys(FINDER_SERVICES))).max(9),
      locationRegex: pattern,
      limit: int(1, 300),
    }),
    defaults: { services: [], locationRegex: "", limit: 100 },
    fields: [
      { key: "services", label: "Roles for these services", type: "multi", options: FINDER_SERVICES, hint: "None ticked = all" },
      { key: "locationRegex", label: "Location", type: "text", placeholder: "e.g. remote|uk|dubai", hint: "Matched against the post's first line; empty = anywhere" },
      { key: "limit", label: "Max leads", type: "number", min: 1, max: 300 },
    ],
  },
  {
    id: "show-hn",
    workflow: "06",
    title: "New launches (Show HN)",
    description: "Products just launched on Hacker News by their makers, with their own website.",
    tag: "show-hn",
    schema: z.object({
      days: int(1, 60),
      minPoints: int(0, 1000),
      keywordRegex: pattern,
      skipPersonal: z.boolean(),
      limit: int(1, 200),
    }),
    defaults: { days: 7, minPoints: 20, keywordRegex: "", skipPersonal: true, limit: 50 },
    fields: [
      { key: "days", label: "Look back (days)", type: "number", min: 1, max: 60 },
      { key: "minPoints", label: "Min upvotes", type: "number", min: 0, max: 1000 },
      { key: "keywordRegex", label: "Title keywords", type: "text", placeholder: "e.g. saas|app|ai", hint: "Empty = all launches" },
      { key: "skipPersonal", label: "Skip personal / hobby projects", type: "switch" },
      { key: "limit", label: "Max leads", type: "number", min: 1, max: 200 },
    ],
  },
  {
    id: "yc",
    workflow: "07",
    title: "YC startups",
    description: "Young Y Combinator startups from the open YC directory: funded, small teams.",
    tag: "yc",
    schema: z.object({
      maxAgeMonths: int(1, 60),
      hiringOnly: z.boolean(),
      maxTeam: int(0, 10000),
      industries: z.array(z.enum(keys(YC_INDUSTRIES))).max(8),
      regionRegex: pattern,
      limit: int(1, 300),
    }),
    defaults: { maxAgeMonths: 12, hiringOnly: true, maxTeam: 50, industries: [], regionRegex: "", limit: 100 },
    fields: [
      { key: "maxAgeMonths", label: "Batches from the last (months)", type: "number", min: 1, max: 60 },
      { key: "maxTeam", label: "Max team size", type: "number", min: 0, max: 10000, hint: "0 = no limit" },
      { key: "industries", label: "Industries", type: "multi", options: YC_INDUSTRIES, hint: "None ticked = all" },
      { key: "regionRegex", label: "Region", type: "text", placeholder: "e.g. europe|united kingdom|remote", hint: "Empty = anywhere" },
      { key: "hiringOnly", label: "Only startups that are hiring", type: "switch" },
      { key: "limit", label: "Max leads", type: "number", min: 1, max: 300 },
    ],
  },
] as const satisfies readonly {
  id: string;
  workflow: string;
  title: string;
  description: string;
  tag: string;
  schema: z.ZodType;
  defaults: Record<string, unknown>;
  fields: readonly FieldSpec[];
}[];

export type AutomationId = (typeof AUTOMATIONS)[number]["id"];
export const AUTOMATION_IDS = AUTOMATIONS.map((a) => a.id) as [AutomationId, ...AutomationId[]];

export function automation(id: string) {
  return AUTOMATIONS.find((a) => a.id === id);
}

/** Saved values merged over the defaults; anything that no longer validates falls back to the default. */
export function settingsFor(id: AutomationId, saved: unknown): Record<string, unknown> {
  const def = automation(id)!;
  const merged = { ...def.defaults, ...(saved && typeof saved === "object" ? saved : {}) };
  const parsed = def.schema.safeParse(merged);
  return parsed.success ? (parsed.data as Record<string, unknown>) : { ...def.defaults };
}

/** The n8n production webhook path of a finder (the "Run from LeadFlow" node). */
export const webhookPath = (id: AutomationId) => `leadflow-run-${id}`;
