import pytest

from app.audit.checks import analyze_html
from app.audit.lighthouse import summarize
from app.audit.rules import rule_problems, severity
from app.context import history_block, seller
from app.llm import LangChainRunner, explain_error
from app.pricing import estimate_cost
from app.prompts import PROMPTS_DIR, prompt
from app.schemas import HistoryItem, Profile, ProviderConfig, ResearchResult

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
    assert estimate_cost("claude-sonnet-5-5", 1_000_000, 0) == 3.0
    assert estimate_cost("gemini-3.1-flash-lite", 1_000_000, 1_000_000) == 0.5
    assert estimate_cost("some-unknown-model", 1000, 1000) == 0.0


def test_error_messages_are_friendly():
    class E(Exception):
        status_code = 401

    assert "invalid" in explain_error("OPENAI", E("Incorrect API key provided"))
    assert "out of credit" in explain_error("ANTHROPIC", Exception("Your credit balance is too low"))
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
        "OPENAI": AuthError("bad key"),
        "GEMINI": {"raw": Raw(), "parsed": ResearchResult(summary="ok"), "parsing_error": None},
    }
    monkeypatch.setattr("app.llm.get_llm", lambda provider, *a, **k: _Model(outcomes[provider]))
    providers = [
        ProviderConfig(provider="OPENAI", model="gpt-5.5", api_key="sk-x"),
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
            providers=[ProviderConfig(provider="ANTHROPIC", model="claude-haiku-5-5", api_key="k")],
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
