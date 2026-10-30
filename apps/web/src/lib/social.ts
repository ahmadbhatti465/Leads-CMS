import { z } from "zod";
import type { ServiceNeed } from "@/lib/services";

/**
 * Social media audit helpers (pure, shared by server and browser).
 * No scraping (hard rule 3): YouTube uses official data; other platforms are audited from what
 * the user saw and pasted or typed in. Website-derived checks reuse the latest website audit.
 */

export const SOCIAL_PLATFORMS = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "X", "TIKTOK", "YOUTUBE", "OTHER"] as const;
export type SocialPlatformKey = (typeof SOCIAL_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<SocialPlatformKey, string> = {
  INSTAGRAM: "Instagram",
  FACEBOOK: "Facebook",
  LINKEDIN: "LinkedIn",
  X: "X",
  TIKTOK: "TikTok",
  YOUTUBE: "YouTube",
  OTHER: "Other",
};

export type SocialIssue = { title: string; detail: string; impact: "high" | "medium" | "low"; category?: string; fix: string };
export type SocialMetrics = {
  handle?: string | null;
  followers?: number | null;
  posts?: number | null;
  last_post_date?: string | null;
  posts_last_30_days?: number | null;
  avg_likes?: number | null;
  avg_comments?: number | null;
  avg_views?: number | null;
  bio?: string | null;
  has_link_in_bio?: boolean | null;
  has_contact_button?: boolean | null;
  profile_complete?: boolean | null;
  name_matches_business?: boolean | null;
};
export type SocialAuditLike = { platform: string; score: number; issues: unknown; createdAt: Date | string };

const count = z.number().int().min(0).max(1_000_000_000).optional();
export const manualMetricsSchema = z.object({
  followers: count,
  posts_last_30_days: count,
  last_post_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-06-30").optional(),
  has_link_in_bio: z.boolean().optional(),
  has_contact_button: z.boolean().optional(),
  profile_complete: z.boolean().optional(),
});

export const socialRunSchema = z
  .object({
    platform: z.enum(SOCIAL_PLATFORMS),
    url: z.string().trim().url().max(500).optional(),
    text: z.string().max(20_000).optional(),
    image: z
      .string()
      .max(8_000_000, "Screenshot is too large")
      .regex(/^data:image\/(png|jpe?g|webp);base64,/, "Screenshot must be PNG, JPEG or WebP")
      .optional(),
    manual: manualMetricsSchema.optional(),
  })
  .refine((s) => s.text?.trim() || s.image || (s.manual && Object.keys(s.manual).length) || (s.platform === "YOUTUBE" && s.url), {
    message: "Paste the profile text, add a screenshot, or fill in the numbers you can see.",
  });
export type SocialRunInput = z.infer<typeof socialRunSchema>;

/** Newest audit per platform. Input must be sorted newest first. */
export function latestPerPlatform<T extends { platform: string }>(audits: T[]): T[] {
  const seen = new Set<string>();
  return audits.filter((a) => !seen.has(a.platform) && !!seen.add(a.platform));
}

const SITE_KEY: Record<string, SocialPlatformKey> = {
  instagram: "INSTAGRAM",
  facebook: "FACEBOOK",
  linkedin: "LINKEDIN",
  x: "X",
  tiktok: "TIKTOK",
  youtube: "YOUTUBE",
};

/** Free checks from the latest website audit: are their profiles linked, working and shareable? */
export function siteSocialIssues(raw: Record<string, unknown> | null | undefined, leadSocials: { platform: string }[]): SocialIssue[] {
  if (!raw || raw.error) return [];
  const page = (raw.page ?? {}) as { socials_on_site?: Record<string, string>; open_graph_complete?: boolean };
  const checked = (raw.socials ?? {}) as Record<string, { resolves?: boolean | null }>;
  const onSite = new Set(Object.keys(page.socials_on_site ?? {}).map((k) => SITE_KEY[k]).filter(Boolean));
  const out: SocialIssue[] = [];

  if (!onSite.size && !leadSocials.length) {
    out.push({
      title: "No social media found",
      detail: "The website links to no social profiles and none are known, so customers can't follow or check them.",
      impact: "high",
      fix: "Set up Instagram/Facebook (or LinkedIn for B2B) and link them from the website.",
    });
  } else if (!onSite.size) {
    out.push({
      title: "Website doesn't link to their social profiles",
      detail: "They have social profiles, but visitors can't find them from the website.",
      impact: "medium",
      fix: "Add social icons to the header or footer.",
    });
  } else {
    const missing = leadSocials.map((s) => s.platform as SocialPlatformKey).filter((p) => p !== "OTHER" && !onSite.has(p));
    if (missing.length) {
      out.push({
        title: `${missing.map((p) => PLATFORM_LABEL[p]).join(", ")} not linked from the website`,
        detail: "Some of their profiles aren't linked from the site.",
        impact: "low",
        fix: "Link every active profile from the website.",
      });
    }
  }
  const broken = Object.entries(checked)
    .filter(([, s]) => s.resolves === false)
    .map(([name]) => PLATFORM_LABEL[SITE_KEY[name] ?? "OTHER"]);
  if (broken.length) {
    out.push({
      title: "Broken social links on the website",
      detail: `These links don't open: ${broken.join(", ")}.`,
      impact: "medium",
      fix: "Update the links to the current profiles.",
    });
  }
  if (page.open_graph_complete === false) {
    out.push({
      title: "Poor previews when the site is shared",
      detail: "Links shared on WhatsApp/Facebook/LinkedIn show no proper image or description.",
      impact: "low",
      fix: "Add Open Graph tags (title, description, image).",
    });
  }
  return out;
}

function issuesOf(a: SocialAuditLike): SocialIssue[] {
  return Array.isArray(a.issues) ? (a.issues as SocialIssue[]) : [];
}

/** A marketing need from weak social profiles (latest audit per platform), or null if they look fine. */
export function socialNeed(latest: SocialAuditLike[]): ServiceNeed | null {
  if (!latest.length) return null;
  const worst = Math.min(...latest.map((a) => a.score));
  const level = worst < 40 ? "high" : worst < 70 ? "medium" : null;
  if (!level) return null;
  const reasons = latest
    .filter((a) => a.score < 70 && issuesOf(a)[0])
    .sort((a, b) => a.score - b.score)
    .map((a) => `${PLATFORM_LABEL[a.platform as SocialPlatformKey] ?? a.platform}: ${issuesOf(a)[0].title}`);
  return { service: "marketing", level, reasons: reasons.slice(0, 4) };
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

/** Short lines for the AI writers, e.g. "Instagram: No Instagram posts in 5 months". */
export function socialLines(latest: SocialAuditLike[], site: SocialIssue[] = []): string[] {
  const lines = latest.flatMap((a) =>
    issuesOf(a)
      .slice(0, 2)
      .map((i) => `${PLATFORM_LABEL[a.platform as SocialPlatformKey] ?? a.platform}: ${i.title}`),
  );
  return [...lines, ...site.slice(0, 2).map((i) => `Website: ${i.title}`)].slice(0, 8);
}
