"""Free, rule-based on-page website checks (no paid APIs)."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from .. import fetch
from .signals import detect_signals, tech_roles

SOCIAL_HOSTS = {
    "instagram.com": "instagram",
    "facebook.com": "facebook",
    "fb.com": "facebook",
    "linkedin.com": "linkedin",
    "twitter.com": "x",
    "x.com": "x",
    "tiktok.com": "tiktok",
    "youtube.com": "youtube",
    "youtu.be": "youtube",
}
BIG_IMAGE_BYTES = 300 * 1024


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").lower().removeprefix("www.")


def analyze_html(html: str, url: str, headers: dict[str, str]) -> dict[str, Any]:
    """Pure HTML analysis (unit-testable)."""
    soup = BeautifulSoup(html, "lxml")
    head = soup.head or soup

    def meta(**attrs: str) -> str | None:
        tag = head.find("meta", attrs=attrs)
        return (tag.get("content") or "").strip() if tag else None

    title = soup.title.get_text(" ", strip=True) if soup.title else None
    description = meta(name=re.compile("^description$", re.I))
    robots = (meta(name=re.compile("^robots$", re.I)) or "").lower()
    x_robots = headers.get("x-robots-tag", "").lower()
    canonical_tag = head.find("link", rel=lambda v: v and "canonical" in (v if isinstance(v, list) else [v]))
    canonical = canonical_tag.get("href") if canonical_tag else None

    h1 = [h.get_text(" ", strip=True)[:120] for h in soup.find_all("h1")]
    h2 = [h.get_text(" ", strip=True)[:120] for h in soup.find_all("h2")]
    levels = [int(h.name[1]) for h in soup.find_all(re.compile("^h[1-6]$"))]
    skipped = any(b - a > 1 for a, b in zip(levels, levels[1:], strict=False))

    images = soup.find_all("img")
    missing_alt = [urljoin(url, i.get("src") or "") for i in images if not (i.get("alt") or "").strip()]
    image_urls = list(dict.fromkeys(urljoin(url, i.get("src")) for i in images if i.get("src") and not i["src"].startswith("data:")))

    og = {p: meta(property=f"og:{p}") for p in ("title", "description", "image", "type")}
    twitter_card = meta(name="twitter:card")

    schema_types: list[str] = []
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except (ValueError, TypeError):
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            item = stack.pop()
            if isinstance(item, dict):
                t = item.get("@type")
                schema_types += t if isinstance(t, list) else ([t] if t else [])
                stack += [v for v in item.values() if isinstance(v, dict | list)]
            elif isinstance(item, list):
                stack += item
    microdata = bool(soup.find(attrs={"itemtype": True}))

    links = []
    socials_found: dict[str, str] = {}
    for a in soup.find_all("a", href=True):
        href = urljoin(url, a["href"]).split("#")[0]
        if not href.startswith(("http://", "https://")):
            continue
        links.append(href)
        host = _host(href)
        for social_host, name in SOCIAL_HOSTS.items():
            if host == social_host or host.endswith("." + social_host):
                socials_found.setdefault(name, href)

    viewport = meta(name=re.compile("^viewport$", re.I))
    text = " ".join(soup.get_text(" ").split())
    return {
        "title": title,
        "title_length": len(title) if title else 0,
        "meta_description": description,
        "meta_description_length": len(description) if description else 0,
        "h1": h1,
        "h2_count": len(h2),
        "heading_levels_skipped": skipped,
        "canonical": canonical,
        "noindex": "noindex" in robots or "noindex" in x_robots,
        "viewport": viewport,
        "mobile_viewport": bool(viewport and "width=device-width" in viewport),
        "lang": (soup.html.get("lang") if soup.html else None),
        "images_total": len(images),
        "images_missing_alt": len(missing_alt),
        "images_missing_alt_sample": missing_alt[:5],
        "image_urls": image_urls[:40],
        "open_graph": og,
        "open_graph_complete": all(og[k] for k in ("title", "description", "image")),
        "twitter_card": twitter_card,
        "schema_types": sorted(set(schema_types))[:20],
        "has_schema": bool(schema_types) or microdata,
        "links": list(dict.fromkeys(links)),
        "socials_on_site": socials_found,
        "word_count": len(text.split()),
        "html_bytes": len(html.encode("utf-8", errors="ignore")),
        "favicon": bool(head.find("link", rel=lambda v: v and "icon" in " ".join(v if isinstance(v, list) else [v]).lower())),
        "signals": detect_signals(soup, html, url, headers),
    }


async def _status(http: httpx.AsyncClient, url: str) -> int | str:
    """HEAD then GET fallback. Returns a status code or an error label."""
    try:
        page = await fetch.fetch_page(http, url, method="HEAD", read_body=False)
        if page.status in (403, 405, 501) or page.status >= 500:
            page = await fetch.fetch_page(http, url, read_body=False)
        return page.status
    except Exception as exc:  # noqa: BLE001
        return type(exc).__name__


async def check_links(http: httpx.AsyncClient, links: list[str], limit: int) -> dict[str, Any]:
    sample = links[:limit]
    sem = asyncio.Semaphore(8)

    async def one(link: str):
        async with sem:
            return link, await _status(http, link)

    results = await asyncio.gather(*(one(link) for link in sample))
    broken = [
        {"url": link, "status": status}
        for link, status in results
        # Social sites routinely block bots (403/429/999) — that's not a broken link.
        if (isinstance(status, int) and status >= 400 and status not in (401, 403, 429, 999))
        or (isinstance(status, str) and status not in ("AgentError",))
    ]
    return {"checked": len(sample), "total_found": len(links), "broken": broken}


async def check_images(http: httpx.AsyncClient, urls: list[str], limit: int = 20) -> dict[str, Any]:
    sem = asyncio.Semaphore(8)

    async def size(u: str):
        async with sem:
            try:
                page = await fetch.fetch_page(http, u, method="HEAD", read_body=False)
                return u, int(page.headers.get("content-length", 0) or 0)
            except Exception:  # noqa: BLE001
                return u, 0

    sizes = await asyncio.gather(*(size(u) for u in urls[:limit]))
    large = sorted(({"url": u, "kb": round(s / 1024)} for u, s in sizes if s > BIG_IMAGE_BYTES), key=lambda x: -x["kb"])
    return {"checked": len(sizes), "large": large[:10], "total_kb": round(sum(s for _, s in sizes) / 1024)}


async def check_socials(http: httpx.AsyncClient, socials: dict[str, str]) -> dict[str, Any]:
    async def one(name: str, url: str):
        status = await _status(http, url)
        ok = isinstance(status, int) and status < 400
        blocked = isinstance(status, int) and status in (401, 403, 429, 999)
        return name, {"url": url, "status": status, "resolves": True if ok else (None if blocked else False)}

    pairs = await asyncio.gather(*(one(n, u) for n, u in socials.items()))
    return dict(pairs)


async def check_site_files(http: httpx.AsyncClient, base: str) -> dict[str, Any]:
    root = f"{urlparse(base).scheme}://{urlparse(base).netloc}"
    out: dict[str, Any] = {"robots_txt": False, "robots_blocks_all": False, "sitemap": None, "sitemap_from_robots": []}
    try:
        robots = await fetch.fetch_page(http, f"{root}/robots.txt")
        if robots.status == 200 and "text" in robots.headers.get("content-type", "text"):
            out["robots_txt"] = True
            lines = [ln.strip() for ln in robots.text.splitlines()]
            out["sitemap_from_robots"] = [ln.split(":", 1)[1].strip() for ln in lines if ln.lower().startswith("sitemap:")][:5]
            agent_all, blocks = False, False
            for ln in lines:
                low = ln.lower()
                if low.startswith("user-agent:"):
                    agent_all = low.split(":", 1)[1].strip() == "*"
                elif agent_all and low.replace(" ", "") == "disallow:/":
                    blocks = True
            out["robots_blocks_all"] = blocks
    except Exception:  # noqa: BLE001
        pass
    for candidate in [*out["sitemap_from_robots"], f"{root}/sitemap.xml", f"{root}/sitemap_index.xml"]:
        try:
            sm = await fetch.fetch_page(http, candidate)
            if sm.status == 200 and ("<urlset" in sm.text or "<sitemapindex" in sm.text):
                out["sitemap"] = candidate
                break
        except Exception:  # noqa: BLE001
            continue
    return out


async def check_hiring(http: httpx.AsyncClient, careers_url: str | None) -> dict[str, Any]:
    """Reads their own careers page (if linked) for tech roles — the strongest buying signal."""
    if not careers_url:
        return {}
    try:
        page = await fetch.fetch_page(http, careers_url)
    except Exception:  # noqa: BLE001 — best effort
        return {"url": careers_url, "roles": {}}
    if page.status >= 400:
        return {"url": careers_url, "roles": {}}
    text = " ".join(BeautifulSoup(page.text, "lxml").get_text(" ").split())
    return {"url": careers_url, "roles": tech_roles(text)}


async def check_https(http: httpx.AsyncClient, url: str) -> dict[str, Any]:
    """Is HTTPS used, and does plain HTTP redirect to it?"""
    host = urlparse(url).netloc
    out: dict[str, Any] = {"https": url.startswith("https://"), "http_redirects_to_https": None, "ssl_error": None}
    try:
        page = await fetch.fetch_page(http, f"http://{host}/", read_body=False)
        out["http_redirects_to_https"] = page.url.startswith("https://")
    except Exception as exc:  # noqa: BLE001
        out["http_redirects_to_https"] = None
        if "ssl" in type(exc).__name__.lower() or "certificate" in str(exc).lower():
            out["ssl_error"] = str(exc)[:200]
    return out
