"""Which of the agency's services does this lead need, and can/will they pay? (rule-based, free)

Input is the raw audit dict (page checks, signals, hiring, Lighthouse). Every need carries the
plain-English reasons behind it so the user — and the script writer — can see why.
"""

from __future__ import annotations

from typing import Any

from ..schemas import Fit, Profile, ServiceNeed
from .signals import stale_years

LEVEL_ORDER = {"high": 0, "medium": 1, "low": 2}


def _lh(raw: dict[str, Any], key: str) -> int | None:
    return (((raw.get("lighthouse") or {}).get("mobile") or {}).get("scores") or {}).get(key)


class _Needs:
    def __init__(self) -> None:
        self.items: dict[str, tuple[int, list[str]]] = {}

    def add(self, service: str, points: int, reason: str) -> None:
        pts, reasons = self.items.get(service, (0, []))
        self.items[service] = (pts + points, [*reasons, reason])

    def result(self) -> list[ServiceNeed]:
        out = []
        for service, (pts, reasons) in self.items.items():
            level = "high" if pts >= 3 else "medium" if pts >= 2 else "low"
            out.append(ServiceNeed(service=service, level=level, reasons=reasons[:4]))  # type: ignore[arg-type]
        return sorted(out, key=lambda n: (LEVEL_ORDER[n.level], -self.items[n.service][0]))


def service_needs(raw: dict[str, Any]) -> list[ServiceNeed]:
    if raw.get("blocked"):
        return []
    if raw.get("error"):
        return [ServiceNeed(service="web", level="high", reasons=[raw["error"]])]
    page = raw.get("page") or {}
    sig = raw.get("signals") or {}
    https = raw.get("https") or {}
    files = raw.get("files") or {}
    hiring = (raw.get("hiring") or {}).get("roles") or {}
    perf, seo, acc, bp = _lh(raw, "performance"), _lh(raw, "seo"), _lh(raw, "accessibility"), _lh(raw, "best-practices")
    n = _Needs()

    # Hiring for a role we offer is the strongest signal there is.
    for service, roles in hiring.items():
        n.add(service, 3, f"Hiring: {', '.join(roles)}")

    # Web development / performance
    if not page.get("mobile_viewport"):
        n.add("web", 2, "Site isn't mobile-friendly")
    if perf is not None and perf < 50:
        n.add("web", 2, f"Very slow on phones (speed {perf}/100)")
    elif perf is not None and perf < 75:
        n.add("web", 1, f"Slow on phones (speed {perf}/100)")
    if sig.get("builder") or sig.get("free_subdomain"):
        n.add("web", 1, f"Built on {sig.get('builder') or 'a free site builder'} — limited and hard to scale")
    if sig.get("jquery_old"):
        n.add("web", 1, "Uses an outdated jQuery version")
    stale = stale_years(sig.get("copyright_year"))
    if stale >= 3:
        n.add("web", 1, f"Site looks unmaintained (footer says {sig['copyright_year']})")
    if (raw.get("response_ms") or 0) > 2000:
        n.add("web", 1, f"Server takes {raw['response_ms'] / 1000:.1f}s to respond")

    # E-commerce
    if sig.get("ecommerce"):
        store = sig.get("store") or "an online store"
        if perf is not None and perf < 60:
            n.add("ecommerce", 2, f"Runs {store} but it's slow on phones — slow stores lose sales")
        elif perf is not None and perf < 80:
            n.add("ecommerce", 1, f"Runs {store} with room to speed up checkout")
        if not https.get("https"):
            n.add("ecommerce", 2, "Sells online without HTTPS")

    # Mobile apps
    if not sig.get("app_links") and (sig.get("ecommerce") or sig.get("booking")):
        n.add("mobile", 1, "Takes orders/bookings online but has no mobile app")

    # AI & automation
    if sig.get("forms") and not sig.get("chat") and not sig.get("booking"):
        n.add("automation", 2, "Enquiries come in through a form only — follow-up is manual")
    if sig.get("booking") and not sig.get("chat"):
        n.add("automation", 1, f"Uses {sig['booking'][0]} — bookings can be synced with CRM/reminders")
    if not sig.get("chat"):
        if sig.get("ecommerce") or (page.get("word_count") or 0) > 1200:
            n.add("ai", 2, "No chat assistant to answer customer questions 24/7")
        else:
            n.add("ai", 1, "No chat or instant answers on the site")
    elif sig["chat"] == ["WhatsApp"]:
        n.add("automation", 1, "Handles customers by WhatsApp by hand — can be automated")

    # Cloud & DevOps
    if (raw.get("response_ms") or 0) > 1500 and sig.get("ecommerce"):
        n.add("cloud", 1, "Slow server response for a store — hosting/caching needs work")
    if https.get("ssl_error"):
        n.add("cloud", 2, "SSL certificate error")

    # Digital marketing / SEO
    seo_misses = sum(
        [
            bool(page.get("noindex")),
            bool(files.get("robots_blocks_all")),
            not page.get("title"),
            not page.get("meta_description"),
            not page.get("h1"),
            not page.get("has_schema"),
            not files.get("sitemap"),
        ]
    )
    if page.get("noindex") or files.get("robots_blocks_all"):
        n.add("marketing", 3, "Hidden from Google (noindex / robots.txt)")
    if seo_misses >= 3:
        n.add("marketing", 2, f"{seo_misses} basic SEO items missing")
    elif seo_misses:
        n.add("marketing", 1, f"{seo_misses} basic SEO item{'s' if seo_misses > 1 else ''} missing")
    if seo is not None and seo < 80:
        n.add("marketing", 1, f"Lighthouse SEO score {seo}/100")
    if not sig.get("analytics"):
        n.add("marketing", 1, "No analytics — they can't see where customers come from")
    if sig.get("ad_pixels") and ((perf is not None and perf < 60) or not sig.get("analytics")):
        n.add("marketing", 2, f"Pays for ads ({', '.join(sig['ad_pixels'])}) but the landing page wastes clicks")

    # UI/UX
    if acc is not None and acc < 70:
        n.add("uiux", 2, f"Accessibility score {acc}/100")
    elif acc is not None and acc < 85:
        n.add("uiux", 1, f"Accessibility score {acc}/100")
    if (page.get("images_missing_alt") or 0) > 3 or page.get("heading_levels_skipped"):
        n.add("uiux", 1, "Content structure/alt text needs work")
    if sig.get("builder") and stale >= 2:
        n.add("uiux", 1, "Dated design on a template builder")

    # QA & security
    broken = len((raw.get("links") or {}).get("broken") or [])
    if broken >= 3:
        n.add("qa", 2, f"{broken} broken links")
    elif broken:
        n.add("qa", 1, f"{broken} broken link{'s' if broken > 1 else ''}")
    if sig.get("mixed_content"):
        n.add("qa", 1, f"{sig['mixed_content']} insecure (http://) resources on an https page")
    missing = sig.get("missing_security_headers") or []
    if len(missing) >= 3:
        n.add("qa", 1, f"Missing security headers: {', '.join(missing)}")
    if not https.get("https"):
        n.add("qa", 2, "No HTTPS")
    if bp is not None and bp < 70:
        n.add("qa", 1, f"Best-practices score {bp}/100")

    return n.result()


def offered(needs: list[ServiceNeed], profile: Profile) -> list[ServiceNeed]:
    """Only the services the user sells (none ticked = all)."""
    allowed = set(profile.offered_services)
    return [n for n in needs if not allowed or n.service in allowed]


def fit(raw: dict[str, Any]) -> Fit:
    """Budget = signs they can pay; intent = signs they're buying right now."""
    if raw.get("blocked"):
        return Fit(signals=["Site blocks automated checks — review it by hand"])
    if raw.get("error"):
        return Fit(signals=["Website is down"])
    sig = raw.get("signals") or {}
    hiring = (raw.get("hiring") or {}).get("roles") or {}
    budget, intent, signals = 0, 0, []

    def add(b: int, i: int, label: str) -> None:
        nonlocal budget, intent
        budget, intent = budget + b, intent + i
        signals.append(label)

    if hiring:
        add(20, 60, "Hiring for tech roles")
    elif sig.get("careers_url"):
        add(20, 10, "Has a careers page (growing team)")
    if sig.get("ad_pixels"):
        add(25, 25, f"Runs paid ads ({', '.join(sig['ad_pixels'])})")
    if sig.get("ecommerce"):
        add(20, 10, f"Sells online{' on ' + sig['store'] if sig.get('store') else ''}")
    if sig.get("app_links"):
        add(15, 0, "Already has a mobile app")
    if sig.get("multi_location"):
        add(15, 0, "Several locations/branches")
    if sig.get("multilingual"):
        add(10, 0, "Multilingual site")
    if (sig.get("internal_pages") or 0) >= 25:
        add(10, 0, f"Large site ({sig['internal_pages']}+ pages linked)")
    if sig.get("booking"):
        add(5, 5, f"Takes bookings online ({sig['booking'][0]})")
    if sig.get("analytics"):
        add(5, 0, "Tracks visitors with analytics")
    if sig.get("free_subdomain"):
        budget -= 20
        signals.append("On a free subdomain (small budget)")
    return Fit(budget=max(0, min(100, budget)), intent=max(0, min(100, intent)), signals=signals)
