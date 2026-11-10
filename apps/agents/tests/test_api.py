import json

import pytest

from app import agents
from app.llm import AgentError
from app.main import _extras, _initial_state
from app.schemas import SocialRequest

from .conftest import LEAD, PROVIDERS


def test_health_is_public(client):
    res = client.get("/health", headers={"X-Internal-Secret": ""})
    assert res.status_code == 200
    assert res.json()["ok"] is True


def test_secret_is_required(client):
    res = client.post("/classify", json={"lead": LEAD, "reply": "hi"}, headers={"X-Internal-Secret": "wrong"})
    assert res.status_code == 401


def test_classify_waits_for_review(client, runner):
    res = client.post("/classify", json={"lead": LEAD, "providers": PROVIDERS, "reply": "Busy until after Eid, ask me later"})
    body = res.json()
    assert res.status_code == 200, body
    assert body["status"] == "awaiting_review"
    assert body["result"]["classification"]["label"] == "NOT_NOW"
    assert body["result"]["classification"]["remind_in_days"] == 45
    assert body["usage"][0]["agent"] == "reply_classifier"
    assert body["usage"][0]["cost_usd"] > 0


def test_review_resumes_the_run(client):
    body = client.post("/classify", json={"lead": LEAD, "providers": PROVIDERS, "reply": "Yes please"}).json()
    res = client.post(f"/review/{body['thread_id']}", json={"approved": True})
    assert res.status_code == 200
    assert res.json()["status"] == "done"
    # Nothing left to review on that thread.
    assert client.post(f"/review/{body['thread_id']}", json={"approved": True}).status_code == 404


def test_scripts_use_supplied_research_without_refetching(client, runner):
    res = client.post(
        "/scripts",
        json={
            "lead": LEAD,
            "providers": PROVIDERS,
            "kinds": ["email_sequence", "loom", "call", "dm_instagram"],
            "research": {"summary": "A dental clinic"},
            "tone": "direct",
            "language": "roman_ur",
        },
    )
    body = res.json()
    assert res.status_code == 200, body
    kinds = [s["kind"] for s in body["result"]["scripts"]]
    assert kinds.count("COLD_EMAIL") == 1
    assert kinds.count("FOLLOWUP_EMAIL") == 3
    assert {"LOOM", "CALL", "DM_INSTAGRAM"} <= set(kinds)
    assert all(agent == "script_writer" for agent, _ in runner.calls)
    cold = next(s for s in body["result"]["scripts"] if s["kind"] == "COLD_EMAIL")
    assert cold["subjects"] == ["quick question", "your site speed"]
    call = next(s for s in body["result"]["scripts"] if s["kind"] == "CALL")
    assert "OBJECTIONS" in call["body"]


def test_scripts_research_the_site_first_when_needed(client, runner, monkeypatch):
    async def fake_collect(url):
        return url, "SmileCraft", "We are a family dental clinic in Lahore offering implants. " * 5

    monkeypatch.setattr(agents, "collect_site_text", fake_collect)
    res = client.post("/scripts", json={"lead": LEAD, "providers": PROVIDERS, "kinds": ["dm_linkedin"]})
    body = res.json()
    assert res.status_code == 200, body
    assert [a for a, _ in runner.calls] == ["research", "script_writer"]
    assert body["result"]["research"]["summary"].startswith("A family dental clinic")
    assert [u["agent"] for u in body["usage"]] == ["research", "script_writer"]


def test_scripts_without_a_key_explain_what_to_do(client):
    res = client.post("/scripts", json={"lead": {**LEAD, "website": None}, "kinds": ["loom"]})
    assert res.status_code == 400
    assert "Settings" in res.json()["error"]


def test_failed_providers_still_report_usage(client, monkeypatch):
    from app import graph

    from .conftest import FakeRunner

    graph.set_runner(FakeRunner(fail_agents={"reply_classifier"}))
    res = client.post("/classify", json={"lead": LEAD, "providers": PROVIDERS, "reply": "hello"})
    assert res.status_code == 502
    body = res.json()
    assert "invalid" in body["error"]
    assert body["usage"][0]["ok"] is False


RAW_AUDIT = {
    "url": "https://smilecraft.example",
    "final_url": "https://smilecraft.example/",
    "page": {"title": None, "mobile_viewport": True, "h1": [], "images_missing_alt": 5, "has_schema": False, "canonical": None, "open_graph_complete": False, "word_count": 900},
    "https": {"https": True, "http_redirects_to_https": True},
    "files": {"sitemap": None, "robots_blocks_all": False},
    "links": {"broken": [{"url": "https://smilecraft.example/old", "status": 404}]},
    "images": {"large": []},
    "socials": {},
    "lighthouse": {"mobile": {"scores": {"performance": 31, "seo": 70, "accessibility": 88}, "metrics": {"lcp": {"display": "9.1 s"}}, "opportunities": [], "failed_seo_audits": []}},
}


@pytest.fixture
def fake_audit(monkeypatch):
    async def run_audit(url, **_kwargs):
        return json.loads(json.dumps(RAW_AUDIT)), []

    monkeypatch.setattr(agents, "run_audit", run_audit)


def test_audit_without_ai_uses_free_rules(client, runner, fake_audit):
    body = client.post("/audit", json={"lead": LEAD}).json()
    assert body["status"] == "done"
    titles = [p["title"] for p in body["result"]["problems"]]
    assert titles[0] == "Very slow on phones"
    assert "Missing page title" in titles
    assert body["result"]["severity"] > 30
    assert body["result"]["scores"]["mobile_performance"] == 31
    assert any("No AI key" in w for w in body["warnings"])
    assert runner.calls == []


def test_audit_with_ai_rewrites_findings(client, runner, fake_audit):
    body = client.post("/audit", json={"lead": LEAD, "providers": PROVIDERS}).json()
    assert body["result"]["hook"].startswith("I noticed your site takes 9 seconds")
    assert runner.calls == [("audit", agents.AuditInsights)]


def test_streaming_emits_progress_and_result(client, fake_audit):
    with client.stream("POST", "/audit?stream=1", json={"lead": LEAD}) as res:
        text = "".join(res.iter_text())
    assert "event: result" in text


async def test_private_urls_are_blocked():
    from app.fetch import assert_public_url

    with pytest.raises(AgentError):
        await assert_public_url("http://127.0.0.1:5432/")
    with pytest.raises(AgentError):
        await assert_public_url("http://localhost/admin")
    with pytest.raises(AgentError):
        await assert_public_url("http://100.64.0.1/")  # carrier-grade NAT


async def test_connections_are_pinned_to_the_checked_address(monkeypatch):
    """DNS rebinding: the connection re-checks the host's addresses itself, so a host that turns
    private after the first check is refused at connect time."""
    from app import fetch

    async def private(_host):
        return ["10.0.0.5"]

    monkeypatch.setattr(fetch, "_resolve", private)
    async with fetch.client() as http:
        with pytest.raises(AgentError):
            await http.get("http://rebinding.example/")


IMG = "data:image/png;base64,iVBORw0KGgo="


def test_social_assisted_reads_screenshot_and_adds_rule_issues(client, runner):
    res = client.post(
        "/social",
        json={"lead": LEAD, "providers": PROVIDERS, "platform": "instagram", "image": IMG, "today": "2026-10-30",
              "manual": {"has_contact_button": False}},
    )
    body = res.json()
    assert res.status_code == 200, body
    r = body["result"]
    assert r["source"] == "assisted" and runner.images == [IMG]
    titles = [i["title"] for i in r["issues"]]
    assert titles[0] == "No Instagram posts in 5 months"  # rule from the extracted date, ranked first
    assert {"Low engagement", "No website link on the profile", "No contact or booking button", "Blurry photos"} <= set(titles)
    assert r["metrics"]["has_contact_button"] is False  # typed-in value kept
    assert r["hook"].startswith("Your Instagram") and 0 <= r["score"] < 50
    assert body["usage"][0]["agent"] == "social"


def test_social_manual_numbers_are_free(client, runner):
    res = client.post("/social", json={"lead": LEAD, "platform": "facebook", "today": "2026-10-30",
                                       "manual": {"followers": 40, "last_post_date": "2026-10-20", "posts_last_30_days": 1}})
    r = res.json()["result"]
    assert res.status_code == 200 and runner.calls == []
    assert [i["title"] for i in r["issues"]] == ["Posts less than once a week", "Very small audience"]
    assert r["hook"].startswith("I was looking at your Facebook")


def test_social_needs_input_and_a_key_for_screenshots(client):
    assert client.post("/social", json={"lead": LEAD, "platform": "tiktok"}).status_code == 400
    res = client.post("/social", json={"lead": LEAD, "platform": "tiktok", "text": "1.2k followers"})
    assert res.status_code == 400 and "AI key" in res.json()["error"]


def test_social_secrets_stay_out_of_checkpoints():
    req = SocialRequest.model_validate({"lead": LEAD, "platform": "youtube", "url": "https://youtube.com/@x", "youtube_api_key": "AIza-secret", "image": IMG})
    state = json.dumps(_initial_state("social", req))
    assert "AIza" not in state and "base64" not in state
    assert _extras(req) == {"youtube_api_key": "AIza-secret", "image": IMG}
