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
