"""Website audit: on-page checks + Lighthouse (mobile & desktop) + links, images, socials."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

from .. import fetch
from ..llm import AgentError
from . import checks, lighthouse

Emit = Callable[[str], None]


async def run_audit(
    url: str,
    *,
    run_lighthouse: bool = True,
    max_links: int = 50,
    lead_socials: dict[str, str] | None = None,
    emit: Emit = lambda _m: None,
) -> tuple[dict[str, Any], list[str]]:
    """Returns (raw findings, warnings). Never raises for a site that is merely broken."""
    url = fetch.normalize_url(url)
    warnings: list[str] = []
    raw: dict[str, Any] = {"url": url, "lighthouse": {}}

    async with fetch.client() as http:
        emit("Fetching the homepage…")
        try:
            page = await fetch.fetch_page(http, url)
        except AgentError:
            raise
        except Exception as exc:  # noqa: BLE001
            raw["error"] = f"The site couldn't be loaded ({type(exc).__name__})."
            return raw, warnings
        if page.status in (401, 403, 429):
            # Bot protection / rate limiting: the site works for people, we just can't check it.
            raw["blocked"] = True
            raw["error"] = f"The site blocks automated checks (HTTP {page.status}). Open it yourself to review it."
            return raw, warnings
        if page.status >= 400:
            raw["error"] = f"The homepage returned HTTP {page.status}."
            return raw, warnings

        raw["final_url"] = page.url
        raw["status"] = page.status
        raw["response_ms"] = page.elapsed_ms
        raw["redirects"] = page.redirects
        raw["page"] = checks.analyze_html(page.text, page.url, page.headers)
        links = raw["page"].pop("links")
        image_urls = raw["page"].pop("image_urls")
        raw["signals"] = raw["page"].pop("signals")

        socials = {**raw["page"]["socials_on_site"], **{k.lower(): v for k, v in (lead_socials or {}).items()}}
        emit("Checking HTTPS, sitemap, links, images, social profiles and careers page…")
        https, files, link_report, images, social_report, hiring = await asyncio.gather(
            checks.check_https(http, page.url),
            checks.check_site_files(http, page.url),
            checks.check_links(http, links, max_links),
            checks.check_images(http, image_urls),
            checks.check_socials(http, socials),
            checks.check_hiring(http, raw["signals"].get("careers_url")),
        )
        raw.update(https=https, files=files, links=link_report, images=images, socials=social_report, hiring=hiring)

    if run_lighthouse:
        if not lighthouse.lighthouse_command():
            warnings.append("Lighthouse isn't installed, so speed scores were skipped. See README → Website audit.")
        else:
            for form_factor in ("mobile", "desktop"):
                emit(f"Running Lighthouse ({form_factor})… this takes up to a minute")
                try:
                    raw["lighthouse"][form_factor] = await lighthouse.run_lighthouse(raw.get("final_url", url), form_factor)
                except Exception as exc:  # noqa: BLE001
                    warnings.append(f"Lighthouse {form_factor} failed: {str(exc)[:200]}")
    return raw, warnings
