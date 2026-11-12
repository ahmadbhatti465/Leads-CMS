"""Social media audit: official YouTube data + rule-based checks on profile metrics.

No scraping (hard rule 3). Instagram / Facebook / LinkedIn / TikTok / X are audited from what the
user saw and pasted (text or screenshot) or typed in; YouTube uses the official Data API (user's
own free key) or YouTube's public RSS feed for /channel/ URLs.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, date, datetime
from urllib.parse import quote, urlparse

from bs4 import BeautifulSoup

from . import fetch
from .llm import AgentError
from .schemas import Problem, SocialMetrics

IMPACT_WEIGHT = {"high": 25, "medium": 12, "low": 5}
PLATFORM_LABEL = {
    "instagram": "Instagram",
    "facebook": "Facebook",
    "linkedin": "LinkedIn",
    "x": "X",
    "tiktok": "TikTok",
    "youtube": "YouTube",
    "other": "the profile",
}
YT_API = "https://www.googleapis.com/youtube/v3"


def _parse_day(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def today_from(value: str | None) -> date:
    return _parse_day(value) or datetime.now(UTC).date()


def merge(base: SocialMetrics, override: SocialMetrics | None) -> SocialMetrics:
    """Fields set in `override` win (the user's own numbers beat extracted ones)."""
    if not override:
        return base
    return base.model_copy(update=override.model_dump(exclude_none=True))


# ───────────── YouTube ─────────────


def youtube_ref(url: str) -> tuple[str, str] | None:
    """('id', 'UC…') | ('handle', '@name') | ('username', 'name') from a channel URL."""
    path = urlparse(url if "://" in url else f"https://{url}").path.strip("/")
    parts = path.split("/")
    if not parts or not parts[0]:
        return None
    if parts[0] == "channel" and len(parts) > 1 and parts[1].startswith("UC"):
        return "id", parts[1]
    if parts[0].startswith("@"):
        return "handle", parts[0]
    if parts[0] == "user" and len(parts) > 1:
        return "username", parts[1]
    if parts[0] == "c" and len(parts) > 1:
        return "handle", f"@{parts[1]}"
    return None


def _video_stats(dates: list[date], views: list[int], today: date) -> dict:
    return {
        "last_post_date": max(dates).isoformat() if dates else None,
        "posts_last_30_days": sum(1 for d in dates if (today - d).days <= 30),
        "avg_views": round(sum(views) / len(views)) if views else None,
    }


def parse_youtube_rss(xml: str, today: date) -> SocialMetrics:
    soup = BeautifulSoup(xml, "xml")
    dates = [d for d in (_parse_day(p.get_text()) for p in soup.find_all("published")[1:]) if d]  # [0] is the channel
    views = [int(s["views"]) for s in soup.find_all("statistics") if s.get("views", "").isdigit()]
    title = soup.find("title")
    return SocialMetrics(handle=title.get_text(strip=True) if title else None, **_video_stats(dates, views, today))


async def youtube_metrics(url: str, api_key: str | None, today: date) -> tuple[SocialMetrics, list[str]]:
    """Returns metrics + warnings. Raises AgentError if the channel can't be identified at all."""
    ref = youtube_ref(url)
    if not ref:
        raise AgentError("That doesn't look like a YouTube channel link (use youtube.com/@name or /channel/UC…).", 422)
    kind, value = ref
    async with fetch.client() as http:
        if not api_key:
            if kind != "id":
                raise AgentError(
                    "Without a YouTube API key only youtube.com/channel/UC… links can be read. "
                    "Add a free key in Settings → Integrations, or paste the channel's text instead.",
                    422,
                )
            page = await fetch.fetch_page(http, f"https://www.youtube.com/feeds/videos.xml?channel_id={quote(value)}")
            if page.status >= 400:
                raise AgentError(f"YouTube returned HTTP {page.status} for that channel.", 422)
            return parse_youtube_rss(page.text, today), ["Read from YouTube's public feed (latest 15 videos); subscriber count needs an API key."]

        param = {"id": "id", "handle": "forHandle", "username": "forUsername"}[kind]
        # The key goes in a header, never the URL: URLs end up in logs and error messages.
        auth = {"X-Goog-Api-Key": api_key}
        page = await fetch.fetch_page(http, f"{YT_API}/channels?part=snippet,statistics,contentDetails&{param}={quote(value)}", headers=auth)
        data = json.loads(page.text or "{}")
        if page.status >= 400:
            message = (data.get("error") or {}).get("message", f"HTTP {page.status}")
            raise AgentError(f"YouTube API: {message}", 422)
        items = data.get("items") or []
        if not items:
            return SocialMetrics(profile_complete=False), ["YouTube says this channel doesn't exist."]
        ch = items[0]
        stats, snippet = ch.get("statistics") or {}, ch.get("snippet") or {}
        uploads = ((ch.get("contentDetails") or {}).get("relatedPlaylists") or {}).get("uploads")

        dates: list[date] = []
        views: list[int] = []
        if uploads:
            pl = json.loads(
                (await fetch.fetch_page(http, f"{YT_API}/playlistItems?part=contentDetails&maxResults=15&playlistId={quote(uploads)}", headers=auth)).text
                or "{}"
            )
            items = pl.get("items") or []
            dates = [d for d in (_parse_day((i.get("contentDetails") or {}).get("videoPublishedAt")) for i in items) if d]
            ids = ",".join((i.get("contentDetails") or {}).get("videoId", "") for i in items[:10])
            if ids:
                vids = json.loads((await fetch.fetch_page(http, f"{YT_API}/videos?part=statistics&id={quote(ids, safe=',')}", headers=auth)).text or "{}")
                views = [int(v["statistics"]["viewCount"]) for v in vids.get("items") or [] if str((v.get("statistics") or {}).get("viewCount", "")).isdigit()]

    description = (snippet.get("description") or "").strip()
    return (
        SocialMetrics(
            handle=snippet.get("customUrl") or snippet.get("title"),
            followers=None if stats.get("hiddenSubscriberCount") else int(stats.get("subscriberCount", 0) or 0),
            posts=int(stats.get("videoCount", 0) or 0),
            bio=description[:300] or None,
            has_link_in_bio=bool(re.search(r"https?://", description)) if description else False,
            profile_complete=bool(description and snippet.get("thumbnails")),
            **_video_stats(dates, views, today),
        ),
        [],
    )


# ───────────── Rules ─────────────


def rule_issues(platform: str, m: SocialMetrics, today: date) -> list[Problem]:
    name = PLATFORM_LABEL.get(platform, platform)
    out: list[Problem] = []

    def add(title: str, detail: str, impact: str, fix: str, category: str = "social") -> None:
        out.append(Problem(title=title, detail=detail, impact=impact, category=category, fix=fix))  # type: ignore[arg-type]

    last = _parse_day(m.last_post_date)
    if last:
        days = (today - last).days
        if days > 90:
            add(
                f"No {name} posts in {days // 30} months",
                f"The last post was on {last:%d %b %Y}. An inactive page makes customers wonder if the business is still open.",
                "high",
                "Plan and schedule 2-3 posts a week.",
            )
        elif days > 30:
            add(f"No {name} posts for {days // 7} weeks", f"The last post was on {last:%d %b %Y}.", "medium", "Keep a weekly posting schedule.")
        elif m.posts_last_30_days is not None and m.posts_last_30_days < 4:
            add(
                "Posts less than once a week",
                f"Only {m.posts_last_30_days} post{'s' if m.posts_last_30_days != 1 else ''} in the last 30 days.",
                "medium",
                "Batch-create content and schedule it.",
            )
    elif m.posts == 0:
        add(f"Empty {name} profile", "The profile has no posts at all.", "high", "Publish a first set of posts that show the business.")

    if m.followers is not None and m.followers < 100 and platform != "linkedin":
        add("Very small audience", f"Only {m.followers} followers, so posts reach almost nobody.", "medium", "Grow followers with local targeting and consistent content.")
    if m.followers and m.followers >= 500:
        interactions = (m.avg_likes or 0) + (m.avg_comments or 0)
        if (m.avg_likes is not None or m.avg_comments is not None) and interactions / m.followers < 0.01:
            add(
                "Low engagement",
                f"Posts get about {interactions} likes/comments from {m.followers:,} followers (under 1%).",
                "medium",
                "Post content people react to: offers, behind the scenes, customer stories.",
            )
        if platform in ("youtube", "tiktok") and m.avg_views is not None and m.avg_views < m.followers * 0.05:
            add("Videos get few views", f"Recent videos average {m.avg_views:,} views for {m.followers:,} subscribers.", "medium", "Improve titles, thumbnails and the first 3 seconds.")

    if m.has_link_in_bio is False:
        add("No website link on the profile", f"Visitors on {name} have no direct way to reach the website.", "medium", "Add the website or a booking link to the profile.")
    if m.has_contact_button is False and platform != "youtube":
        add("No contact or booking button", "Interested people can't call, message or book from the profile.", "medium", "Turn on the contact / book button.")
    if m.profile_complete is False:
        add("Incomplete profile", "The profile is missing a photo, category or description.", "medium", "Complete every profile field.")
    elif platform != "x" and m.bio is not None and len(m.bio.strip()) < 20:
        add("Weak bio", "The bio doesn't say what they do, where, or why to choose them.", "low", "Rewrite the bio with service, location and a call to action.")
    if m.name_matches_business is False:
        add("Inconsistent branding", "The profile name doesn't match the business name, which confuses people searching for it.", "low", "Use the same business name everywhere.")
    return out


def health(issues: list[Problem]) -> int:
    """0-100, higher = healthier profile (fewer/smaller problems)."""
    return max(0, 100 - sum(IMPACT_WEIGHT[p.impact] for p in issues))


def merge_issues(rules: list[Problem], extra: list[Problem]) -> list[Problem]:
    seen = {p.title.lower() for p in rules}
    out = [*rules, *(p for p in extra[:4] if p.title.lower() not in seen)]
    order = {"high": 0, "medium": 1, "low": 2}
    return sorted(out, key=lambda p: order[p.impact])[:8]
