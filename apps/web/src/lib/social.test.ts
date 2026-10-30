import { describe, expect, it } from "vitest";
import { mergeNeeds } from "./services";
import { latestPerPlatform, siteSocialIssues, socialLines, socialNeed, socialRunSchema } from "./social";

const audit = (platform: string, score: number, title: string, createdAt = "2026-10-30") => ({
  platform,
  score,
  createdAt,
  issues: [{ title, detail: "", impact: "high" as const, fix: "" }],
});

describe("siteSocialIssues", () => {
  it("flags a business with no social presence at all", () => {
    expect(siteSocialIssues({ page: { socials_on_site: {} } }, []).map((i) => i.title)).toEqual(["No social media found"]);
  });

  it("flags unlinked, broken and unshareable profiles", () => {
    const raw = {
      page: { socials_on_site: { instagram: "https://instagram.com/x" }, open_graph_complete: false },
      socials: { instagram: { resolves: false } },
    };
    expect(siteSocialIssues(raw, [{ platform: "INSTAGRAM" }, { platform: "FACEBOOK" }]).map((i) => i.title)).toEqual([
      "Facebook not linked from the website",
      "Broken social links on the website",
      "Poor previews when the site is shared",
    ]);
  });

  it("ignores failed or missing audits", () => {
    expect(siteSocialIssues(null, [])).toEqual([]);
    expect(siteSocialIssues({ error: "down" }, [])).toEqual([]);
  });
});

describe("social needs", () => {
  const latest = latestPerPlatform([
    audit("INSTAGRAM", 30, "No Instagram posts in 5 months"),
    audit("INSTAGRAM", 90, "old", "2026-01-01"),
    audit("FACEBOOK", 65, "No contact or booking button"),
  ]);

  it("keeps the newest audit per platform", () => {
    expect(latest.map((a) => a.score)).toEqual([30, 65]);
  });

  it("turns weak profiles into a marketing need", () => {
    expect(socialNeed(latest)).toEqual({
      service: "marketing",
      level: "high",
      reasons: ["Instagram: No Instagram posts in 5 months", "Facebook: No contact or booking button"],
    });
    expect(socialNeed([audit("X", 85, "Weak bio")])).toBeNull();
    expect(socialNeed([])).toBeNull();
  });

  it("raises an existing marketing need instead of duplicating it", () => {
    const merged = mergeNeeds(
      [
        { service: "web", level: "medium", reasons: ["Slow"] },
        { service: "marketing", level: "low", reasons: ["No analytics"] },
      ],
      socialNeed(latest),
    );
    expect(merged.map((n) => `${n.service}:${n.level}`)).toEqual(["marketing:high", "web:medium"]);
    expect(merged[0].reasons.at(-1)).toBe("No analytics");
  });

  it("writes short lines for the AI writers", () => {
    expect(socialLines(latest, [{ title: "No social media found", detail: "", impact: "high", fix: "" }])).toEqual([
      "Instagram: No Instagram posts in 5 months",
      "Facebook: No contact or booking button",
      "Website: No social media found",
    ]);
  });
});

describe("socialRunSchema", () => {
  it("needs something to audit", () => {
    expect(socialRunSchema.safeParse({ platform: "INSTAGRAM" }).success).toBe(false);
    expect(socialRunSchema.safeParse({ platform: "INSTAGRAM", manual: { followers: 120 } }).success).toBe(true);
    expect(socialRunSchema.safeParse({ platform: "YOUTUBE", url: "https://youtube.com/@x" }).success).toBe(true);
    expect(socialRunSchema.safeParse({ platform: "TIKTOK", image: "data:text/html;base64,xx" }).success).toBe(false);
  });
});
