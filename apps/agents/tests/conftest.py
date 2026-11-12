import os

# Configure before the app (and its cached settings) is imported: no DB, known secret.
os.environ["DATABASE_URL"] = ""
os.environ["AGENTS_INTERNAL_SECRET"] = "test-secret"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import graph  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.llm import AgentFailed  # noqa: E402
from app.schemas import (  # noqa: E402
    AuditInsights,
    CallScript,
    DmScript,
    EmailDraft,
    EmailSequence,
    FollowupDraft,
    FollowupEmail,
    LoomScript,
    Objection,
    Problem,
    ReplyClassification,
    ResearchResult,
    SocialExtraction,
    SocialMetrics,
    UsageEntry,
)

get_settings.cache_clear()

CANNED = {
    ResearchResult: ResearchResult(summary="A family dental clinic in Lahore.", services=["Implants", "Whitening"]),
    AuditInsights: AuditInsights(
        problems=[Problem(title="Very slow on phones", detail="Takes 9s to load.", impact="high", category="performance", fix="Compress images.")],
        summary="The site is slow on phones.",
        hook="I noticed your site takes 9 seconds to load on phones.",
    ),
    LoomScript: LoomScript.model_validate(
        {
            "title": "SmileCraft quick wins",
            "duration_seconds": 75,
            "sections": [
                {"timestamp": "0:00", "label": "Hook", "script": "Hi Ayesha", "on_screen": "Homepage"},
                {"timestamp": "0:10", "label": "Problem", "script": "It loads slowly", "on_screen": "Lighthouse"},
                {"timestamp": "0:45", "label": "CTA", "script": "Book a call", "on_screen": "Booking page"},
            ],
        }
    ),
    CallScript: CallScript(
        opener="Hi",
        permission="Got 30 seconds?",
        pain_point="Slow site",
        value="More bookings",
        questions=["How do patients find you?"],
        objections=[Objection(objection=f"Objection {i}", response="Fair enough") for i in range(6)],
        close="15 minutes Thursday?",
        voicemail="Hi, it's Ahmad",
    ),
    EmailSequence: EmailSequence(
        cold=EmailDraft(subjects=["quick question", "your site speed"], body="Hi Ayesha, ..."),
        followups=[FollowupEmail(day_offset=d, subjects=["re: quick question"], body=f"Bump {d}") for d in (3, 7, 14)],
    ),
    DmScript: DmScript(opener="Hey! Love the clinic.", follow_up="Just bumping this"),
    FollowupDraft: FollowupDraft(action="email", reason="No reply yet", subject="re: quick question", body="Hi again"),
    SocialExtraction: SocialExtraction(
        metrics=SocialMetrics(handle="smilecraft", followers=2400, last_post_date="2026-06-02", avg_likes=8, avg_comments=1, has_link_in_bio=False),
        issues=[Problem(title="Blurry photos", detail="Several posts use blurry phone photos.", impact="low", category="social", fix="Shoot in daylight.")],
        summary="Quiet since June.",
        hook="Your Instagram has lovely smile makeovers, but nothing new since June.",
    ),
    ReplyClassification: ReplyClassification(
        label="NOT_NOW", confidence=0.9, summary="Busy until Eid", remind_in_days=45, suggested_response="No problem!"
    ),
}


class FakeRunner:
    """Returns canned structured outputs; records calls. Costs nothing."""

    def __init__(self, fail_agents: set[str] | None = None):
        self.calls: list[tuple[str, type]] = []
        self.images: list[str] | None = None
        self.fail_agents = fail_agents or set()

    async def structured(self, *, agent, schema, system, user, providers, temperature=0.4, images=None):
        self.calls.append((agent, schema))
        self.images = images
        if not providers:
            from app.llm import AgentError

            raise AgentError("No AI provider is set up.", 400)
        p = providers[0]
        if agent in self.fail_agents:
            raise AgentFailed("Your Claude key is invalid.", [UsageEntry(agent=agent, provider=p.provider, model=p.model, ok=False, error="invalid")])
        return CANNED[schema], [UsageEntry(agent=agent, provider=p.provider, model=p.model, input_tokens=100, output_tokens=50, cost_usd=0.001)]


@pytest.fixture
def runner():
    fake = FakeRunner()
    graph.set_runner(fake)
    return fake


@pytest.fixture
def client(runner):
    from app.main import app

    with TestClient(app) as c:
        c.headers["X-Internal-Secret"] = "test-secret"
        yield c


LEAD = {"id": "lead_1", "name": "Ayesha Khan", "first_name": "Ayesha", "company": "SmileCraft Dental", "website": "https://smilecraft.example"}
PROVIDERS = [{"provider": "OPENROUTER", "model": "nvidia/nemotron-3.5-lightning:free", "api_key": "sk-or-test"}]
