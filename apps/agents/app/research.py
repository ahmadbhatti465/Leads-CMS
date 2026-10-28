"""Collects readable text from a lead's website for the research agent."""

from __future__ import annotations

import re
from urllib.parse import urljoin, urlparse

import trafilatura
from bs4 import BeautifulSoup

from . import fetch
from .llm import AgentError

INTERESTING = re.compile(r"about|services?|what-we-do|our-work|treatments|menu|products|team|company", re.I)
MAX_CHARS = 7000


def _extract(html: str) -> str:
    text = trafilatura.extract(html, include_comments=False, include_tables=False, favor_recall=True) or ""
    if len(text) < 200:  # JS-heavy or tiny pages: fall back to visible text
        soup = BeautifulSoup(html, "lxml")
        for tag in soup(["script", "style", "noscript", "svg"]):
            tag.decompose()
        text = " ".join(soup.get_text(" ").split())
    return text


def _candidate_links(html: str, base: str) -> list[str]:
    soup = BeautifulSoup(html, "lxml")
    host = urlparse(base).hostname
    seen: list[str] = []
    for a in soup.find_all("a", href=True):
        href = urljoin(base, a["href"]).split("#")[0]
        label = f"{a.get_text(' ', strip=True)} {href}"
        if urlparse(href).hostname == host and INTERESTING.search(label) and href not in seen and href.rstrip("/") != base.rstrip("/"):
            seen.append(href)
    return seen[:2]


async def collect_site_text(url: str) -> tuple[str, str, str]:
    """Returns (final_url, page_title, combined text) from the homepage and up to two key pages."""
    url = fetch.normalize_url(url)
    async with fetch.client() as http:
        try:
            home = await fetch.fetch_page(http, url)
        except AgentError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AgentError(f"Couldn't open {url}: {type(exc).__name__}", 422) from exc
        if home.status >= 400:
            raise AgentError(f"{url} returned HTTP {home.status}.", 422)

        title_match = re.search(r"<title[^>]*>(.*?)</title>", home.text, re.I | re.S)
        title = " ".join(title_match.group(1).split()) if title_match else ""
        parts = [f"[Homepage] {_extract(home.text)}"]
        for link in _candidate_links(home.text, home.url):
            try:
                page = await fetch.fetch_page(http, link)
                if page.status < 400:
                    parts.append(f"[{urlparse(link).path}] {_extract(page.text)}")
            except Exception:  # noqa: BLE001 — extra pages are best effort
                continue

    text = "\n\n".join(parts)
    return home.url, title, text[:MAX_CHARS]
