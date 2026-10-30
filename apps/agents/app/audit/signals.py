"""Business signals from a homepage: tech stack, tracking, sales channels, hiring.

Pure functions over HTML/headers already fetched for the audit — no extra paid APIs. They tell
which services a lead needs (see needs.py) and whether they look able and ready to buy.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

# (label, regex over raw HTML). Order matters only for display.
TECH = [
    ("WordPress", r"/wp-content/|/wp-includes/|<meta[^>]+generator[^>]+wordpress"),
    # Match asset paths / markup, not words — a blog post *mentioning* WooCommerce isn't a store.
    ("Elementor", r"/plugins/elementor/|elementor-(?:element|widget|section)"),
    ("WooCommerce", r"/plugins/woocommerce/|woocommerce-(?:page|cart|js|no-js)|wc-block-"),
    ("Shopify", r"cdn\.shopify\.com|shopify\.theme|myshopify\.com"),
    ("Wix", r"static\.wixstatic\.com|wix\.com website builder|x-wix-"),
    ("Squarespace", r"squarespace\.com|static1\.squarespace"),
    ("Webflow", r"webflow\.(?:js|com|io)|data-wf-page"),
    ("GoDaddy Builder", r"img1\.wsimg\.com|godaddy website builder"),
    ("Joomla", r"/media/jui/|<meta[^>]+generator[^>]+joomla"),
    ("Magento", r"mage/cookies|/static/version\d+/frontend/|Magento_\w+/"),
    ("Next.js", r"/_next/static/|__NEXT_DATA__"),
    ("Nuxt", r"/_nuxt/|__NUXT__"),
    ("Gatsby", r"___gatsby"),
    ("Astro", r"astro-island|/_astro/"),
    ("React", r"data-reactroot|react-dom"),
    ("Angular", r"ng-version="),
    ("Vue", r"data-v-[0-9a-f]{6,}"),
    ("jQuery", r"jquery[.-]?(?:\d[\d.]*)?(?:\.min)?\.js"),
    ("Bootstrap", r"bootstrap(?:\.min)?\.(?:css|js)"),
]
BUILDERS = {"Wix", "Squarespace", "GoDaddy Builder", "Webflow", "Joomla"}
MODERN = {"Next.js", "Nuxt", "Gatsby", "Astro"}
STORES = {"Shopify", "WooCommerce", "Magento"}

ANALYTICS = [
    ("Google Analytics", r"gtag\(|google-analytics\.com|googletagmanager\.com/gtag"),
    ("Google Tag Manager", r"googletagmanager\.com/gtm\.js|GTM-[A-Z0-9]{4,}"),
    ("Hotjar", r"static\.hotjar\.com"),
    ("Microsoft Clarity", r"clarity\.ms"),
    ("Plausible / Matomo", r"plausible\.io|matomo|piwik"),
]
AD_PIXELS = [
    ("Meta Pixel", r"connect\.facebook\.net/[^\"']*fbevents|fbq\("),
    ("Google Ads", r"googleadservices\.com|AW-\d{6,}"),
    ("TikTok Pixel", r"analytics\.tiktok\.com|ttq\.load"),
    ("LinkedIn Insight", r"snap\.licdn\.com|_linkedin_partner_id"),
    ("Snap / Pinterest", r"sc-static\.net/scevent|pintrk\("),
]
CHAT = [
    ("WhatsApp", r"wa\.me/|api\.whatsapp\.com|whatsapp://"),
    ("Tawk.to", r"embed\.tawk\.to"),
    ("Intercom", r"widget\.intercom\.io|intercomSettings"),
    ("Crisp", r"client\.crisp\.chat"),
    ("Tidio", r"code\.tidio\.co"),
    ("Drift", r"js\.driftt\.com"),
    ("Zendesk", r"static\.zdassets\.com"),
    ("HubSpot", r"js\.hs-scripts\.com|js\.usemessages\.com"),
    ("Messenger", r"m\.me/|facebook\.com/customer_chat"),
]
BOOKING = [
    ("Calendly", r"calendly\.com"),
    ("Cal.com", r"cal\.com/"),
    ("Acuity", r"acuityscheduling\.com"),
    ("Booksy", r"booksy\.com"),
    ("Setmore", r"setmore\.com"),
    ("SimplyBook", r"simplybook\.(?:me|it)"),
    ("Fresha", r"fresha\.com"),
    ("OpenTable", r"opentable\.com"),
    ("Food ordering", r"(?:foodpanda|ubereats|deliveroo|doordash|grubhub|talabat)\.[a-z.]{2,6}/"),
]
CAREERS = re.compile(r"\b(careers?|jobs?|join[- ](?:us|our[- ]team)|we'?re[- ]hiring|vacanc(?:y|ies)|work[- ]with[- ]us)\b", re.I)
CART = re.compile(r"add[- ]to[- ]cart|href=[\"'][^\"']*/(?:cart|checkout|basket)\b|woocommerce-cart|shopping[- ]bag", re.I)
MULTI_LOCATION = re.compile(r"\b(our (?:locations|branches|clinics|stores|outlets)|find a (?:store|branch|location)|\d+\s+(?:locations|branches|outlets))\b", re.I)
COPYRIGHT = re.compile(r"(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?((?:19|20)\d{2})", re.I)
JQUERY_VERSION = re.compile(r"jquery[.-]?(\d)\.(\d+)", re.I)
SECURITY_HEADERS = {
    "strict-transport-security": "HSTS",
    "content-security-policy": "Content-Security-Policy",
    "x-frame-options": "X-Frame-Options",
    "x-content-type-options": "X-Content-Type-Options",
}

# Tech roles a careers page may advertise → the service that role signals demand for.
ROLES = [
    ("web", r"(?:front[- ]?end|back[- ]?end|full[- ]?stack|web|react|next\.?js|php|wordpress|shopify|laravel|node(?:\.js)?)\s+(?:developer|engineer)"),
    ("mobile", r"(?:mobile|ios|android|flutter|react native|swift|kotlin)\s+(?:app\s+)?(?:developer|engineer)"),
    ("ai", r"\b(?:machine learning|ml|ai|data|nlp|computer vision|llm|genai)\s+(?:engineer|scientist|developer)|\bdata scientist"),
    ("cloud", r"devops|site reliability|sre\b|cloud (?:engineer|architect)|platform engineer|kubernetes|aws (?:engineer|architect)"),
    ("qa", r"\bqa\b|quality assurance|test(?:ing)? (?:engineer|automation)|sdet|automation tester"),
    ("uiux", r"ui/?ux|product designer|ux (?:designer|researcher)|ui designer"),
    ("marketing", r"seo (?:specialist|executive|manager)|digital marketing|performance marketing|social media (?:manager|executive)|\bppc\b"),
    ("automation", r"automation (?:engineer|specialist)|integration (?:engineer|developer)|rpa|zapier|n8n|make\.com|crm (?:admin|developer)"),
]


def _hits(patterns: list[tuple[str, str]], html: str) -> list[str]:
    return [label for label, rx in patterns if re.search(rx, html, re.I)]


def detect_signals(soup: BeautifulSoup, html: str, url: str, headers: dict[str, str]) -> dict[str, Any]:
    host = (urlparse(url).hostname or "").lower()
    low_headers = {k.lower(): v for k, v in headers.items()}
    tech = _hits(TECH, html)
    if "x-wix-request-id" in low_headers and "Wix" not in tech:
        tech.append("Wix")
    if "x-shopid" in low_headers and "Shopify" not in tech:
        tech.append("Shopify")

    jquery = JQUERY_VERSION.search(html)
    jquery_old = bool(jquery and int(jquery.group(1)) < 3)

    app_links: dict[str, str] = {}
    careers_url: str | None = None
    internal: set[str] = set()
    for a in soup.find_all("a", href=True):
        href = urljoin(url, a["href"]).split("#")[0]
        link_host = (urlparse(href).hostname or "").lower()
        if "apps.apple.com" in link_host or "itunes.apple.com" in link_host:
            app_links.setdefault("ios", href)
        elif "play.google.com" in link_host and "/store/apps" in href:
            app_links.setdefault("android", href)
        elif link_host == host:
            internal.add(urlparse(href).path.rstrip("/") or "/")
            if not careers_url and CAREERS.search(f"{a.get_text(' ', strip=True)} {urlparse(href).path}"):
                careers_url = href

    years = [int(y) for y in COPYRIGHT.findall(html)]
    text = " ".join(soup.get_text(" ").split())
    # Enquiry forms only (email/phone/message field) — not search or newsletter-less login boxes.
    forms = [
        f
        for f in soup.find_all("form")
        if f.find("textarea") or f.find("input", attrs={"type": re.compile("^(email|tel)$", re.I)})
        or f.find("input", attrs={"name": re.compile("e-?mail|phone|message", re.I)})
    ]
    is_https = url.startswith("https://")
    mixed = (
        len({s for s in re.findall(r"""(?:src|href)=["'](http://[^"']+\.(?:js|css|png|jpe?g|gif|webp|svg))""", html, re.I)})
        if is_https
        else 0
    )

    return {
        "tech": tech,
        "builder": next((t for t in tech if t in BUILDERS), None),
        "modern_stack": any(t in MODERN for t in tech),
        "jquery_old": jquery_old,
        "store": next((t for t in tech if t in STORES), None),
        "ecommerce": any(t in STORES for t in tech) or bool(CART.search(html)),
        "analytics": _hits(ANALYTICS, html),
        "ad_pixels": _hits(AD_PIXELS, html),
        "chat": _hits(CHAT, html),
        "booking": _hits(BOOKING, html),
        "app_links": app_links,
        "careers_url": careers_url,
        "forms": len(forms),
        "internal_pages": len(internal),
        "multi_location": bool(MULTI_LOCATION.search(text)),
        "multilingual": bool(soup.find("link", hreflang=True)),
        "copyright_year": max(years) if years else None,
        "mixed_content": mixed,
        "missing_security_headers": [label for h, label in SECURITY_HEADERS.items() if h not in low_headers] if is_https else [],
        "free_subdomain": host.endswith((".wixsite.com", ".blogspot.com", ".wordpress.com", ".weebly.com", ".business.site", ".godaddysites.com")),
    }


def tech_roles(text: str) -> dict[str, list[str]]:
    """Services → role phrases found in a careers page (e.g. {"mobile": ["flutter developer"]})."""
    out: dict[str, list[str]] = {}
    for service, rx in ROLES:
        found = {" ".join(m.group(0).lower().split()) for m in re.finditer(rx, text, re.I)}
        if found:
            out[service] = sorted(found)[:3]
    return out


def stale_years(copyright_year: int | None, now: datetime | None = None) -> int:
    if not copyright_year:
        return 0
    return max(0, (now or datetime.now(UTC)).year - copyright_year)
