/** Lead fields that can be mapped from an import file or edited in forms. */

export const SOCIAL_FIELDS = {
  instagram: "INSTAGRAM",
  facebook: "FACEBOOK",
  linkedin: "LINKEDIN",
  x: "X",
  tiktok: "TIKTOK",
  youtube: "YOUTUBE",
} as const;
export type SocialKey = keyof typeof SOCIAL_FIELDS;

export const LEAD_FIELDS = [
  { key: "name", label: "Name", aliases: ["full name", "contact", "contact name", "owner", "person"] },
  { key: "firstName", label: "First name", aliases: ["first", "firstname", "given name"] },
  { key: "company", label: "Company", aliases: ["business", "business name", "company name", "organization", "brand"] },
  { key: "email", label: "Email", aliases: ["e-mail", "email address", "mail"] },
  { key: "phone", label: "Phone", aliases: ["phone number", "mobile", "cell", "whatsapp", "contact number", "tel"] },
  { key: "website", label: "Website", aliases: ["url", "site", "web", "domain", "website url"] },
  { key: "instagram", label: "Instagram", aliases: ["ig", "insta"] },
  { key: "facebook", label: "Facebook", aliases: ["fb"] },
  { key: "linkedin", label: "LinkedIn", aliases: ["linked in"] },
  { key: "x", label: "X / Twitter", aliases: ["twitter", "x.com"] },
  { key: "tiktok", label: "TikTok", aliases: ["tik tok"] },
  { key: "youtube", label: "YouTube", aliases: ["yt"] },
  { key: "country", label: "Country", aliases: ["country code"] },
  { key: "city", label: "City", aliases: ["town", "location"] },
  { key: "niche", label: "Niche", aliases: ["industry", "category", "sector", "type"] },
  { key: "source", label: "Source", aliases: ["lead source", "found on"] },
  { key: "notes", label: "Notes", aliases: ["note", "comments", "comment", "description"] },
  { key: "problemFound", label: "Problem found", aliases: ["problem", "issue", "pain point"] },
] as const;

export type LeadFieldKey = (typeof LEAD_FIELDS)[number]["key"];

/** A mapping target: a built-in field, a custom field ("custom:<key>"), or ignored (""). */
export type MappingTarget = LeadFieldKey | `custom:${string}` | "";
export type ColumnMapping = Record<string, MappingTarget>;

// "E-mail Address", "email_address" and "EmailAddress" all compare equal.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Guesses a mapping from header names, e.g. "E-mail Address" → email. */
export function guessMapping(headers: string[], customKeys: string[] = []): ColumnMapping {
  const used = new Set<string>();
  const mapping: ColumnMapping = {};
  for (const header of headers) {
    const h = norm(header);
    let target: MappingTarget = "";
    for (const f of LEAD_FIELDS) {
      if (used.has(f.key)) continue;
      if (norm(f.key) === h || norm(f.label) === h || f.aliases.some((a) => norm(a) === h)) {
        target = f.key;
        break;
      }
    }
    if (!target) {
      const custom = customKeys.find((k) => norm(k) === h && !used.has(`custom:${k}`));
      if (custom) target = `custom:${custom}`;
    }
    if (target) used.add(target);
    mapping[header] = target;
  }
  return mapping;
}
