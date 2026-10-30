/** The agency services a lead can need. Keys match `Service` in apps/agents/app/schemas.py. */
export const SERVICES = [
  { key: "web", label: "Web Development" },
  { key: "ecommerce", label: "E-commerce" },
  { key: "mobile", label: "Mobile Apps" },
  { key: "ai", label: "AI & Machine Learning" },
  { key: "automation", label: "IT Automation (n8n)" },
  { key: "cloud", label: "Cloud & DevOps" },
  { key: "marketing", label: "Digital Marketing & SEO" },
  { key: "uiux", label: "UI/UX Design" },
  { key: "qa", label: "QA & Testing" },
] as const;

export type ServiceKey = (typeof SERVICES)[number]["key"];
export const SERVICE_KEYS = SERVICES.map((s) => s.key) as [ServiceKey, ...ServiceKey[]];

export type ServiceNeed = { service: ServiceKey; level: "high" | "medium" | "low"; reasons: string[] };
export type Fit = { budget: number; intent: number; signals: string[] };

export function isServiceKey(key: string): key is ServiceKey {
  return (SERVICE_KEYS as string[]).includes(key);
}

export function serviceLabel(key: string) {
  return SERVICES.find((s) => s.key === key)?.label ?? key;
}

/** Needs for services the user sells (none ticked = all), strongest first. */
export function offeredNeeds(needs: ServiceNeed[] | null | undefined, offered: string[]): ServiceNeed[] {
  return (needs ?? []).filter((n) => !offered.length || offered.includes(n.service));
}

/** Service keys worth filtering on: high or medium needs. */
export function needKeys(needs: ServiceNeed[] | null | undefined): string[] {
  return (needs ?? []).filter((n) => n.level !== "low").map((n) => n.service);
}

const LEVEL = { high: 0, medium: 1, low: 2 };

/** Adds the social need into the audit's needs (raising marketing's level if social is worse). */
export function mergeNeeds(needs: ServiceNeed[], extra: ServiceNeed | null): ServiceNeed[] {
  if (!extra) return needs;
  const existing = needs.find((n) => n.service === extra.service);
  const merged = existing
    ? needs.map((n) =>
        n === existing
          ? { ...n, level: LEVEL[extra.level] < LEVEL[n.level] ? extra.level : n.level, reasons: [...extra.reasons, ...n.reasons].slice(0, 6) }
          : n,
      )
    : [...needs, extra];
  return merged.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
}

/** Intent floor for leads whose source shows buying intent (e.g. hiring for a role we offer). */
export const SOURCE_INTENT = 50;

/**
 * Folds what the lead source told us (Lead.sourceNeeds / intentSignals, e.g. from the HN "Who is
 * hiring" workflow) into the audit's needs and fit. needs stays null only if nothing is known.
 */
export function applySourceSignals(needs: ServiceNeed[] | null, fit: Fit | null, sourceNeeds: string[], intentSignals: string[]) {
  const reasons = intentSignals.length ? intentSignals.slice(0, 2) : ["From the lead source"];
  let merged = needs;
  for (const key of sourceNeeds.filter(isServiceKey)) merged = mergeNeeds(merged ?? [], { service: key, level: "high", reasons });
  const boosted: Fit | null = intentSignals.length
    ? { budget: fit?.budget ?? 0, intent: Math.max(fit?.intent ?? 0, SOURCE_INTENT), signals: [...intentSignals.slice(0, 2), ...(fit?.signals ?? [])] }
    : fit;
  return { needs: merged, fit: boosted };
}
