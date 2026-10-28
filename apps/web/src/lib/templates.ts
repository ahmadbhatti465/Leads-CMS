/** Template variables: pure string filling, no AI (free). */

export const TEMPLATE_VARIABLES = [
  { key: "first_name", label: "Lead's first name", fallback: "there" },
  { key: "name", label: "Lead's full name", fallback: "" },
  { key: "company", label: "Company", fallback: "your business" },
  { key: "website", label: "Website (domain)", fallback: "your website" },
  { key: "problem", label: "Problem found", fallback: "a few quick wins" },
  { key: "hook", label: "Audit hook sentence", fallback: "" },
  { key: "niche", label: "Niche", fallback: "your industry" },
  { key: "city", label: "City", fallback: "your area" },
  { key: "my_name", label: "Your name", fallback: "" },
  { key: "my_business", label: "Your business name", fallback: "" },
  { key: "booking_link", label: "Your booking link", fallback: "" },
] as const;

export type TemplateVarKey = (typeof TEMPLATE_VARIABLES)[number]["key"];
export type TemplateValues = Partial<Record<TemplateVarKey, string | null | undefined>>;

const VAR_RE = /\{\s*([a-z_]+)\s*\}/g;

/** Fills {variables}. Missing values use friendly fallbacks; unknown {tokens} are left untouched. */
export function fillTemplate(text: string, values: TemplateValues): { text: string; missing: TemplateVarKey[] } {
  const missing = new Set<TemplateVarKey>();
  const out = text.replace(VAR_RE, (match, raw: string) => {
    const def = TEMPLATE_VARIABLES.find((v) => v.key === raw);
    if (!def) return match;
    const value = values[def.key]?.toString().trim();
    if (value) return value;
    missing.add(def.key);
    return def.fallback;
  });
  // Tidy up doubled spaces / spaces before punctuation left by empty fallbacks.
  const tidy = out.replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1");
  return { text: tidy, missing: [...missing] };
}

export function usedVariables(text: string): string[] {
  return [...new Set([...text.matchAll(VAR_RE)].map((m) => m[1]))];
}

/** First line/sentence of the problem text, kept short enough to drop into a sentence. */
function shortProblem(problem?: string | null): string | null {
  if (!problem) return null;
  const first = problem.split(/[\n;]|(?<=\.)\s/)[0].trim().replace(/\.$/, "");
  if (!first) return null;
  // Lowercase the first letter so it reads mid-sentence — but not acronyms like "HTTP" or "SEO".
  return /^[A-Z][A-Z0-9]/.test(first) ? first : first.charAt(0).toLowerCase() + first.slice(1);
}

export function valuesForLead(
  lead: {
    name: string;
    firstName?: string | null;
    company?: string | null;
    websiteDomain?: string | null;
    website?: string | null;
    problemFound?: string | null;
    niche?: string | null;
    city?: string | null;
  },
  profile: { myName?: string | null; businessName?: string | null; bookingLink?: string | null },
  hook?: string | null,
): TemplateValues {
  return {
    first_name: lead.firstName ?? lead.name.split(/\s+/)[0],
    name: lead.name,
    company: lead.company ?? lead.name,
    website: lead.websiteDomain ?? lead.website ?? undefined,
    problem: shortProblem(lead.problemFound),
    hook,
    niche: lead.niche,
    city: lead.city,
    my_name: profile.myName,
    my_business: profile.businessName,
    booking_link: profile.bookingLink,
  };
}
