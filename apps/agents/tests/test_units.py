from datetime import date

import pytest
from bs4 import BeautifulSoup

from app.audit.checks import analyze_html
from app.audit.lighthouse import summarize
from app.audit.needs import fit, offered, service_needs
from app.audit.rules import rule_problems, severity
from app.audit.signals import detect_signals, tech_roles
from app.context import history_block, seller
from app.llm import LangChainRunner, explain_error
from app.pricing import estimate_cost
from app.prompts import PROMPTS_DIR, prompt
from app.schemas import HistoryItem, Profile, ProviderConfig, ResearchResult, SocialMetrics
from app.social import health, parse_youtube_rss, rule_issues, youtube_ref

HTML = """
<html lang="en"><head>
<title>SmileCraft Dental | Best Dentist in Lahore</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta property="og:title" content="SmileCraft">
<link rel="canonical" href="https://smilecraft.example/">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Dentist","name":"SmileCraft"}]}</script>
</head><body>
<h1>Welcome</h1><h3>Skipped a level</h3>
<img src="/a.jpg"><img src="/b.jpg" alt="Clinic"><img src="data:image/png;base64,xx">
<a href="https://instagram.com/smilecraft">IG</a> <a href="/about">About</a> <a href="mailto:x@y.z">mail</a>
</body></html>
"""


def test_analyze_html():
    r = analyze_html(HTML, "https://smilecraft.example/", {})
    assert r["title"].startswith("SmileCraft")
    assert r["noindex"] is True
    assert r["mobile_viewport"] is True
    assert r["h1"] == ["Welcome"]
    assert r["heading_levels_skipped"] is True
    assert r["images_missing_alt"] == 2
    assert r["schema_types"] == ["Dentist"]
    assert r["canonical"] == "https://smilecraft.example/"
    assert r["open_graph_complete"] is False
    assert r["socials_on_site"] == {"instagram": "https://instagram.com/smilecraft"}
    assert "https://smilecraft.example/about" in r["links"]
    assert all(not link.startswith("mailto") for link in r["links"])


def test_rules_rank_high_impact_first():
    raw = {
        "page": analyze_html(HTML, "https://smilecraft.example/", {}),
        "https": {"https": False},
        "files": {"sitemap": None},
        "links": {"broken": []},
        "images": {"large": []},
        "socials": {"facebook": {"resolves": False}},
        "lighthouse": {},
    }
    problems = rule_problems(raw)
    assert problems[0].impact == "high"
    titles = [p.title for p in problems]
    assert "Hidden from Google" in titles and "Not secure (no HTTPS)" in titles and "Broken social links" in titles
    assert 0 < severity(problems, raw) <= 100


def test_unreachable_site_is_one_problem():
    problems = rule_problems({"error": "The homepage returned HTTP 500."})
    assert len(problems) == 1 and problems[0].impact == "high"


def test_lighthouse_summary():
    report = {
        "categories": {"performance": {"score": 0.42}, "seo": {"score": 0.9, "auditRefs": [{"id": "meta-description"}]}, "accessibility": {"score": None}, "best-practices": {"score": 1}},
        "audits": {
            "largest-contentful-paint": {"numericValue": 9100, "displayValue": "9.1 s"},
            "meta-description": {"score": 0, "scoreDisplayMode": "binary", "title": "Document does not have a meta description"},
            "render-blocking-resources": {"score": 0.3, "title": "Eliminate render-blocking resources", "displayValue": "1.2 s", "details": {"type": "opportunity", "overallSavingsMs": 1200}},
        },
        "finalDisplayedUrl": "https://x.example/",
    }
    s = summarize(report)
    assert s["scores"] == {"performance": 42, "seo": 90, "accessibility": None, "best-practices": 100}
    assert s["metrics"]["lcp"]["display"] == "9.1 s"
    assert s["opportunities"][0]["id"] == "render-blocking-resources"
    assert s["failed_seo_audits"] == ["Document does not have a meta description"]


def test_pricing_prefix_match():
    assert estimate_cost("claude-sonnet-5-5", 1_000_000, 0) == 2.0
    assert estimate_cost("claude-opus-5-5", 1_000_000, 1_000_000) == 24.0
    assert estimate_cost("claude-opus-5", 1_000_000, 0) == 5.0
    assert estimate_cost("claude-fable-5-2", 0, 1_000_000) == 40.0
    assert estimate_cost("claude-haiku-5-5", 1_000_000, 0) == 0.1
    assert estimate_cost("claude-haiku-4-5", 1_000_000, 0) == 1.0
    assert estimate_cost("gpt-5-mini", 1_000_000, 0) == 0.25
    assert estimate_cost("gemini-3.1-flash-lite", 1_000_000, 1_000_000) == 0.5
    assert estimate_cost("some-unknown-model", 1000, 1000) == 0.0


def test_error_messages_are_friendly():
    class E(Exception):
        status_code = 401

    assert "invalid" in explain_error("OPENROUTER", E("Incorrect API key provided"))
    assert "out of credit" in explain_error("GEMINI", Exception("Your credit balance is too low"))
    assert "rate limit" in explain_error("GEMINI", Exception("429 RESOURCE_EXHAUSTED"))


def test_history_block_keeps_newest_within_budget():
    items = [HistoryItem(type="EMAIL", direction="OUT", body="x" * 500, occurred_at=f"2026-10-{d:02d}") for d in range(1, 21)]
    text = history_block(items, limit_chars=1200)
    assert "2026-10-20" in text and "2026-10-01" not in text


class _Chain:
    def __init__(self, outcome):
        self.outcome = outcome

    async def ainvoke(self, _messages):
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


class _Model:
    def __init__(self, outcome):
        self.outcome = outcome

    def with_structured_output(self, _schema, **_kw):
        return _Chain(self.outcome)


async def test_runner_falls_back_to_next_provider(monkeypatch):
    class Raw:
        usage_metadata = {"input_tokens": 10, "output_tokens": 5}

    class AuthError(Exception):
        status_code = 401

    outcomes = {
        "OPENROUTER": AuthError("bad key"),
        "GEMINI": {"raw": Raw(), "parsed": ResearchResult(summary="ok"), "parsing_error": None},
    }
    monkeypatch.setattr("app.llm.get_llm", lambda provider, *a, **k: _Model(outcomes[provider]))
    providers = [
        ProviderConfig(provider="OPENROUTER", model="nvidia/nemotron-3.5-lightning:free", api_key="sk-or-x"),
        ProviderConfig(provider="GEMINI", model="gemini-3.1-flash-lite", api_key="AIza"),
    ]
    result, usage = await LangChainRunner().structured(agent="research", schema=ResearchResult, system="s", user="u", providers=providers)
    assert result.summary == "ok"
    assert [u.ok for u in usage] == [False, True]
    assert "invalid" in usage[0].error
    assert usage[1].input_tokens == 10


async def test_runner_reports_all_failures(monkeypatch):
    from app.llm import AgentFailed

    monkeypatch.setattr("app.llm.get_llm", lambda *a, **k: _Model(TimeoutError()))
    with pytest.raises(AgentFailed) as exc:
        await LangChainRunner().structured(
            agent="research",
            schema=ResearchResult,
            system="s",
            user="u",
            providers=[ProviderConfig(provider="GEMINI", model="gemini-3.1-flash-lite", api_key="k")],
        )
    assert "took too long" in exc.value.message


def test_seller_uses_profile_services():
    me = seller(Profile(business_name="Acme Labs", services="Web Development, Mobile Apps,\n n8n automation"))
    assert me == "Acme Labs, a digital services company (services offered: Web Development, Mobile Apps, n8n automation)"
    assert "web development and SEO" in seller(Profile())
    assert len(seller(Profile(services="x " * 1000))) < 700


def test_every_prompt_fills_seller():
    me = seller(Profile(business_name="Acme Labs", services="QA & Testing"))
    for path in PROMPTS_DIR.glob("*.md"):
        text = prompt(path.stem, seller=me, platform="Instagram")
        assert "$seller" not in text and "freelance SEO" not in text, path.name


STORE_HTML = """
<html><head><title>Bloom Florist</title>
<script src="https://cdn.shopify.com/s/files/theme.js"></script>
<script>fbq('init', '123');</script>
<script src="/js/jquery-1.12.4.min.js"></script>
<link rel="alternate" hreflang="ur" href="/ur">
</head><body>
<a href="/collections/all">Shop</a> <a href="/careers">Join our team</a>
<a href="https://apps.apple.com/app/bloom/id1">App Store</a>
<form><input name="email"></form>
<button>Add to cart</button>
<img src="http://bloom.example/old.png">
<footer>© 2019 Bloom Florist · our locations</footer>
</body></html>
"""


def test_detect_signals():
    s = detect_signals(BeautifulSoup(STORE_HTML, "lxml"), STORE_HTML, "https://bloom.example/", {"Strict-Transport-Security": "max-age=1"})
    assert s["store"] == "Shopify" and s["ecommerce"] is True
    assert s["ad_pixels"] == ["Meta Pixel"] and s["analytics"] == []
    assert s["jquery_old"] is True and s["copyright_year"] == 2019
    assert s["careers_url"] == "https://bloom.example/careers"
    assert s["app_links"] == {"ios": "https://apps.apple.com/app/bloom/id1"}
    assert s["multilingual"] is True and s["multi_location"] is True
    assert s["mixed_content"] == 1
    assert "HSTS" not in s["missing_security_headers"] and "Content-Security-Policy" in s["missing_security_headers"]


def test_tech_roles():
    roles = tech_roles("We're hiring a Senior Flutter Developer and a QA automation tester. Said the chair.")
    assert roles["mobile"] == ["flutter developer"]
    assert "qa" in roles and "ai" not in roles


def test_service_needs_and_fit():
    raw = {
        "page": {"mobile_viewport": True, "title": "x", "meta_description": "y", "h1": ["z"], "has_schema": True, "forms": 1},
        "files": {"sitemap": "s"},
        "https": {"https": True},
        "signals": {"ecommerce": True, "store": "Shopify", "ad_pixels": ["Meta Pixel"], "analytics": [], "chat": [], "booking": [], "app_links": {}, "forms": 1},
        "hiring": {"roles": {"mobile": ["flutter developer"]}},
        "lighthouse": {"mobile": {"scores": {"performance": 35, "seo": 95, "accessibility": 90}}},
    }
    needs = {n.service: n for n in service_needs(raw)}
    assert needs["mobile"].level == "high" and "Hiring: flutter developer" in needs["mobile"].reasons
    assert needs["ecommerce"].level == "medium"
    assert needs["marketing"].level == "high"  # pays for ads on a slow page + no analytics
    assert "cloud" not in needs
    f = fit(raw)
    assert f.intent >= 85 and f.budget >= 60
    only_web = offered(list(needs.values()), Profile(offered_services=["web"]))
    assert {n.service for n in only_web} <= {"web"}
    assert service_needs({"error": "down"})[0].service == "web" and fit({"error": "down"}).budget == 0


def test_signals_ignore_words_in_text():
    html = "<html><body><p>WooCommerce and Magento news: proceed to checkout faster with HubSpot.</p></body></html>"
    s = detect_signals(BeautifulSoup(html, "lxml"), html, "https://news.example/", {})
    assert s["tech"] == [] and s["ecommerce"] is False and s["chat"] == []


def test_blocked_site_is_not_a_need():
    raw = {"blocked": True, "error": "The site blocks automated checks (HTTP 429)."}
    assert service_needs(raw) == [] and rule_problems(raw) == [] and fit(raw).budget == 0


def test_youtube_ref():
    assert youtube_ref("https://www.youtube.com/channel/UCabc123") == ("id", "UCabc123")
    assert youtube_ref("youtube.com/@SmileCraft/videos") == ("handle", "@SmileCraft")
    assert youtube_ref("https://youtube.com/user/smile") == ("username", "smile")
    assert youtube_ref("https://youtube.com/watch?v=x") is None


def test_youtube_rss_parse():
    xml = """<?xml version="1.0"?><feed xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
    <title>SmileCraft</title><published>2015-01-01T00:00:00+00:00</published>
    <entry><published>2026-10-20T10:00:00+00:00</published><media:group><media:community><media:statistics views="120"/></media:community></media:group></entry>
    <entry><published>2026-08-01T10:00:00+00:00</published><media:group><media:community><media:statistics views="80"/></media:community></media:group></entry>
    </feed>"""
    m = parse_youtube_rss(xml, date(2026, 10, 30))
    assert m.handle == "SmileCraft" and m.last_post_date == "2026-10-20"
    assert m.posts_last_30_days == 1 and m.avg_views == 100


def test_social_rules_and_health():
    today = date(2026, 10, 30)
    assert rule_issues("instagram", SocialMetrics(posts=0), today)[0].title == "Empty Instagram profile"
    weeks = rule_issues("linkedin", SocialMetrics(last_post_date="2026-09-01", followers=50), today)
    assert [p.title for p in weeks] == ["No LinkedIn posts for 8 weeks"]  # small audience is normal on LinkedIn
    yt = rule_issues("youtube", SocialMetrics(followers=10_000, avg_views=200, has_contact_button=False), today)
    assert [p.title for p in yt] == ["Videos get few views"]
    assert health([]) == 100 and health(rule_issues("x", SocialMetrics(posts=0, profile_complete=False), today)) == 63


def test_opencode_uses_zen_gateway_and_explains_free_limit():
    from app.llm import OPENCODE_BASE_URL, explain_error, get_llm

    llm = get_llm("OPENCODE", "big-pickle", 0.3, "sk-test")
    assert str(llm.openai_api_base) == OPENCODE_BASE_URL
    assert "free quota" in explain_error("OPENCODE", Exception("FreeUsageLimitError: subscribe to OpenCode Go"))
    assert "billing details" in explain_error("OPENCODE", Exception("Error code: 403 - This API key can't call models"))


def test_openrouter_uses_its_gateway_and_explains_errors():
    from app.llm import OPENROUTER_BASE_URL, explain_error, get_llm

    llm = get_llm("OPENROUTER", "nvidia/nemotron-3.5-lightning:free", 0.3, "sk-or-test")
    assert str(llm.openai_api_base) == OPENROUTER_BASE_URL
    assert llm.model_name == "nvidia/nemotron-3.5-lightning:free"
    assert "no tool support" in explain_error("OPENROUTER", Exception("No endpoints found that support tool use"))
    assert "openrouter.ai" in explain_error("OPENROUTER", Exception("Insufficient credits. Add more using https://openrouter.ai"))
