"""Rule-based problem list + severity score.

Works without any AI key (free). When an AI provider is configured, these findings are
rewritten into plain English and re-ranked by the audit agent.
"""

from __future__ import annotations

from typing import Any

from ..schemas import Problem

IMPACT_WEIGHT = {"high": 14, "medium": 7, "low": 3}


def _score(lh: dict[str, Any] | None, key: str) -> int | None:
    return ((lh or {}).get("scores") or {}).get(key)


def rule_problems(raw: dict[str, Any]) -> list[Problem]:
    page = raw.get("page") or {}
    https = raw.get("https") or {}
    files = raw.get("files") or {}
    links = raw.get("links") or {}
    images = raw.get("images") or {}
    mobile = raw.get("lighthouse", {}).get("mobile")
    socials = raw.get("socials") or {}
    out: list[Problem] = []

    def add(title: str, detail: str, impact: str, category: str, fix: str) -> None:
        out.append(Problem(title=title, detail=detail, impact=impact, category=category, fix=fix))  # type: ignore[arg-type]

    if raw.get("blocked"):
        return out
    if raw.get("error"):
        add("Website didn't load", raw["error"], "high", "other", "Fix hosting/DNS so the site loads reliably.")
        return out

    perf = _score(mobile, "performance")
    if perf is not None and perf < 50:
        lcp = ((mobile or {}).get("metrics") or {}).get("lcp", {}).get("display")
        add(
            "Very slow on phones",
            f"Mobile speed score is {perf}/100" + (f" and the main content takes {lcp} to appear" if lcp else "") + ". Visitors leave before it loads.",
            "high",
            "performance",
            "Compress images, remove unused scripts and enable caching.",
        )
    elif perf is not None and perf < 75:
        add("Slow on phones", f"Mobile speed score is {perf}/100.", "medium", "performance", "Optimize images and scripts.")

    if page.get("noindex"):
        add("Hidden from Google", "The page tells search engines not to index it (noindex).", "high", "seo", "Remove the noindex tag.")
    if files.get("robots_blocks_all"):
        add("robots.txt blocks Google", "robots.txt disallows all crawlers.", "high", "seo", "Fix robots.txt rules.")
    if not https.get("https") or https.get("ssl_error"):
        add("Not secure (no HTTPS)", "Browsers show a 'Not secure' warning, which scares customers away.", "high", "security", "Install a free SSL certificate.")
    elif https.get("http_redirects_to_https") is False:
        add("HTTP version doesn't redirect", "The http:// address doesn't forward to the secure https:// site.", "medium", "security", "Redirect the http:// address to https://.")
    if not page.get("mobile_viewport"):
        add("Not mobile-friendly", "The page has no mobile viewport setting, so it looks tiny on phones.", "high", "mobile", "Make the layout responsive.")
    if not page.get("title"):
        add("Missing page title", "The homepage has no title, which is what Google shows as the headline.", "high", "seo", "Write a keyword-rich title.")
    elif page.get("title_length", 0) > 65 or page.get("title_length", 0) < 15:
        add("Weak page title", f"The title is {page['title_length']} characters (ideal 30-60).", "medium", "seo", "Rewrite the title with the main service + city.")
    if not page.get("meta_description"):
        add("No meta description", "Google has to guess the text under their listing, which lowers clicks.", "medium", "seo", "Write a compelling meta description.")
    if not page.get("h1"):
        add("No main heading (H1)", "The page has no H1 heading telling Google what it's about.", "medium", "seo", "Add one clear H1 with the main service.")
    elif len(page.get("h1", [])) > 1:
        add("Multiple H1 headings", f"There are {len(page['h1'])} H1 headings, which dilutes the main topic.", "low", "seo", "Keep a single H1.")
    if page.get("images_missing_alt", 0) > 0:
        n = page["images_missing_alt"]
        add(f"{n} images without alt text", "Images without descriptions are invisible to Google Images and screen readers.", "medium" if n > 3 else "low", "accessibility", "Add descriptive alt text.")
    if images.get("large"):
        biggest = images["large"][0]
        add("Heavy images", f"{len(images['large'])} images are over 300 KB (largest ~{biggest['kb']} KB).", "medium", "performance", "Compress and convert images to WebP.")
    if not page.get("has_schema"):
        add("No structured data", "No schema markup, so Google can't show rich results (ratings, hours, location).", "medium", "seo", "Add LocalBusiness schema.")
    if not files.get("sitemap"):
        add("No sitemap.xml", "Without a sitemap, Google may miss pages.", "low", "seo", "Generate and submit a sitemap.")
    if not page.get("canonical"):
        add("No canonical tag", "Duplicate URLs can split ranking signals.", "low", "seo", "Add a canonical tag.")
    if not page.get("open_graph_complete"):
        add("Poor link previews", "Shared links on WhatsApp/Facebook show no proper image or description.", "low", "social", "Add Open Graph tags.")
    if links.get("broken"):
        n = len(links["broken"])
        add(f"{n} broken link{'s' if n > 1 else ''}", "Broken links frustrate visitors and waste Google's crawl.", "medium" if n > 2 else "low", "content", "Fix or remove broken links.")
    if 0 < page.get("word_count", 0) < 250:
        add("Very little text", f"Only ~{page['word_count']} words on the homepage — not enough for Google to rank it.", "medium", "content", "Add helpful service content.")
    dead_socials = [n for n, s in socials.items() if s.get("resolves") is False]
    if dead_socials:
        add("Broken social links", f"These social profiles don't load: {', '.join(dead_socials)}.", "low", "social", "Update the social links.")
    seo = _score(mobile, "seo")
    if seo is not None and seo < 80 and not any(p.category == "seo" and p.impact == "high" for p in out):
        add("Low SEO score", f"Lighthouse SEO score is {seo}/100.", "medium", "seo", "Fix the basic on-page SEO issues.")
    acc = _score(mobile, "accessibility")
    if acc is not None and acc < 70:
        add("Hard to use for some visitors", f"Accessibility score is {acc}/100.", "low", "accessibility", "Fix contrast, labels and tap targets.")

    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(out, key=lambda p: order[p.impact])[:12]


def severity(problems: list[Problem], raw: dict[str, Any]) -> int:
    """0-100: higher means more problems = bigger opportunity for the sender."""
    score = sum(IMPACT_WEIGHT[p.impact] for p in problems)
    perf = _score(raw.get("lighthouse", {}).get("mobile"), "performance")
    if perf is not None:
        score += max(0, 70 - perf) // 3
    return max(0, min(100, score))


def scores_digest(raw: dict[str, Any]) -> dict[str, int | None]:
    lh = raw.get("lighthouse") or {}
    return {
        "mobile_performance": _score(lh.get("mobile"), "performance"),
        "desktop_performance": _score(lh.get("desktop"), "performance"),
        "seo": _score(lh.get("mobile"), "seo"),
        "accessibility": _score(lh.get("mobile"), "accessibility"),
        "best_practices": _score(lh.get("mobile"), "best-practices"),
    }
