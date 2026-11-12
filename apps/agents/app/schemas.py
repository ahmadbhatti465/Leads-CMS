"""Request/response models shared by the API, the graph and the agents.

Every agent result is a Pydantic model so the LLM is forced into structured output.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, SecretStr

Provider = Literal["OPENAI", "GEMINI", "ANTHROPIC", "OPENCODE"]
Tone = Literal["friendly", "professional", "direct"]
Language = Literal["en", "ur", "roman_ur"]


# ───────────── Inputs from the web app ─────────────


class ProviderConfig(BaseModel):
    provider: Provider
    model: str = Field(min_length=1, max_length=120)
    api_key: SecretStr


class LeadInput(BaseModel):
    id: str
    name: str
    first_name: str | None = None
    company: str | None = None
    email: str | None = None
    phone: str | None = None
    website: str | None = None
    niche: str | None = None
    city: str | None = None
    country: str | None = None
    problem_found: str | None = None
    notes: str | None = None
    socials: dict[str, str] = Field(default_factory=dict)


Service = Literal["web", "ecommerce", "mobile", "ai", "automation", "cloud", "marketing", "uiux", "qa"]


class Profile(BaseModel):
    my_name: str | None = None
    business_name: str | None = None
    services: str | None = None
    offered_services: list[Service] = Field(default_factory=list)  # empty = all
    past_results: str | None = None
    portfolio_links: list[str] = Field(default_factory=list)
    booking_link: str | None = None
    signature: str | None = None


class AgentRequest(BaseModel):
    lead: LeadInput
    profile: Profile = Field(default_factory=Profile)
    # Ordered: first is preferred, the rest are fallbacks. May be empty for rule-only work.
    providers: list[ProviderConfig] = Field(default_factory=list, max_length=6)


class HistoryItem(BaseModel):
    id: str | None = None
    type: str
    direction: str = "NONE"
    platform: str | None = None
    subject: str | None = None
    body: str | None = None
    outcome: str | None = None
    occurred_at: str


class ResearchRequest(AgentRequest):
    pass


class AuditRequest(AgentRequest):
    url: str | None = None
    run_lighthouse: bool = True
    max_links: int = Field(default=50, ge=0, le=50)
    research: ResearchResult | None = None


SocialPlatformName = Literal["instagram", "facebook", "linkedin", "x", "tiktok", "youtube", "other"]


class SocialMetrics(BaseModel):
    """What a public profile shows. Every field is optional: fill only what is actually visible."""

    handle: str | None = Field(default=None, description="Profile handle or page name as shown")
    followers: int | None = Field(default=None, description="Followers / subscribers / page likes")
    posts: int | None = Field(default=None, description="Total posts or videos, if shown")
    last_post_date: str | None = Field(default=None, description="Date of the newest post as YYYY-MM-DD, only if visible")
    posts_last_30_days: int | None = Field(default=None, description="Posts in the 30 days before today, only if their dates are visible")
    avg_likes: int | None = Field(default=None, description="Average likes/reactions on the visible recent posts")
    avg_comments: int | None = Field(default=None, description="Average comments on the visible recent posts")
    avg_views: int | None = Field(default=None, description="Average views on the visible recent videos")
    bio: str | None = Field(default=None, description="Bio / about text, verbatim, max 300 characters")
    has_link_in_bio: bool | None = Field(default=None, description="Is a website link shown on the profile?")
    has_contact_button: bool | None = Field(default=None, description="Is a contact / call / book / message button or contact info shown?")
    profile_complete: bool | None = Field(default=None, description="Profile photo, name, category and bio all present?")
    name_matches_business: bool | None = Field(default=None, description="Does the profile name match the business name?")


class SocialRequest(AgentRequest):
    platform: SocialPlatformName
    url: str | None = None
    # Assisted mode: the user looked at the profile and pasted its text and/or a screenshot.
    text: str | None = Field(default=None, max_length=20_000)
    image: str | None = Field(default=None, max_length=8_000_000, description="data:image/...;base64 screenshot")
    manual: SocialMetrics | None = None
    youtube_api_key: SecretStr | None = None
    today: str | None = Field(default=None, description="YYYY-MM-DD; defaults to the server date")


class SocialExtraction(BaseModel):
    metrics: SocialMetrics
    issues: list[Problem] = Field(
        default_factory=list,
        description="Max 4 problems visible in the content itself (quality, branding, consistency, replies to comments) — not the numbers",
    )
    summary: str = Field(description="1-2 sentences on how this profile is doing, for the business owner")
    hook: str = Field(description="One specific, friendly sentence to open outreach about their social media")


ScriptRequestKind = Literal["loom", "call", "email_sequence", "dm_instagram", "dm_linkedin", "dm_facebook"]


class ScriptsRequest(AgentRequest):
    kinds: list[ScriptRequestKind] = Field(min_length=1, max_length=6)
    tone: Tone = "friendly"
    language: Language = "en"
    research: ResearchResult | None = None
    audit: AuditDigest | None = None
    social: list[str] = Field(default_factory=list, max_length=12)  # "Instagram: no posts in 4 months"
    instructions: str | None = Field(default=None, max_length=1000)
    # Research the website first when no research was supplied (one extra AI call).
    auto_research: bool = True


class FollowupStep(BaseModel):
    channel: Literal["EMAIL", "CALL", "LOOM", "DM"]
    day_offset: int = 0
    step_number: int = 1
    total_steps: int = 1
    instruction: str | None = None


class FollowupRequest(AgentRequest):
    step: FollowupStep
    history: list[HistoryItem] = Field(default_factory=list, max_length=60)
    tone: Tone = "friendly"
    language: Language = "en"
    research: ResearchResult | None = None
    audit: AuditDigest | None = None
    social: list[str] = Field(default_factory=list, max_length=12)


class ClassifyRequest(AgentRequest):
    reply: str = Field(min_length=1, max_length=20_000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=30)
    language: Language = "en"


class EmbedRequest(BaseModel):
    lead_id: str
    limit: int = Field(default=200, ge=1, le=1000)


class ReviewRequest(BaseModel):
    approved: bool = True
    edited: dict | None = None


# ───────────── Agent outputs (structured LLM output) ─────────────


class ResearchResult(BaseModel):
    """What the business does, for whom, and anything useful for personalization."""

    summary: str = Field(description="2-3 sentence plain-English summary of the business")
    services: list[str] = Field(default_factory=list, description="Main products/services, max 8")
    audience: str = Field(default="", description="Who their customers are")
    location: str = Field(default="", description="Where they operate, if stated")
    brand_tone: str = Field(default="", description="How the brand talks (e.g. premium, family-friendly)")
    personalization_hooks: list[str] = Field(
        default_factory=list, description="Specific, verifiable details worth mentioning in outreach, max 5"
    )


class Problem(BaseModel):
    title: str = Field(description="Short problem title in plain English, max 10 words")
    detail: str = Field(description="One or two sentences: what is wrong and why it costs them customers")
    impact: Literal["high", "medium", "low"]
    category: Literal["performance", "seo", "mobile", "security", "content", "social", "accessibility", "other"]
    fix: str = Field(description="One-sentence fix idea, using one of the services the sender offers")


class ServiceNeed(BaseModel):
    """One service the lead appears to need, with the evidence (rule-based, free)."""

    service: Service
    level: Literal["high", "medium", "low"]
    reasons: list[str] = Field(default_factory=list)


class Fit(BaseModel):
    """Can and will they buy? 0-100 each, with the signals behind it."""

    budget: int = 0
    intent: int = 0
    signals: list[str] = Field(default_factory=list)


class AuditInsights(BaseModel):
    problems: list[Problem] = Field(description="Problems ranked by business impact, most important first, max 10")
    summary: str = Field(description="2-3 sentence summary for the business owner, no jargon")
    hook: str = Field(description="One specific sentence to open outreach with, referencing the biggest problem")


class AuditDigest(BaseModel):
    """The compact part of an audit that script writing needs."""

    url: str | None = None
    problems: list[Problem] = Field(default_factory=list)
    hook: str | None = None
    summary: str | None = None
    scores: dict[str, int | None] = Field(default_factory=dict)
    needs: list[ServiceNeed] = Field(default_factory=list)


class LoomSection(BaseModel):
    timestamp: str = Field(description='Start time like "0:00"')
    label: str = Field(description="Hook / Problem / Fix / CTA etc.")
    script: str = Field(description="What to say")
    on_screen: str = Field(description="What to show on screen")


class LoomScript(BaseModel):
    title: str
    duration_seconds: int = Field(ge=30, le=180)
    sections: list[LoomSection] = Field(min_length=3, max_length=8)


class Objection(BaseModel):
    objection: str
    response: str


class CallScript(BaseModel):
    opener: str
    permission: str = Field(description="Ask for 30 seconds of their time")
    pain_point: str
    value: str
    questions: list[str] = Field(description="2-4 discovery questions")
    objections: list[Objection] = Field(min_length=6, max_length=10)
    close: str = Field(description="Ask for a short meeting")
    voicemail: str


class EmailDraft(BaseModel):
    subjects: list[str] = Field(min_length=1, max_length=5, description="Subject line options")
    body: str


class FollowupEmail(EmailDraft):
    day_offset: int = Field(description="Days after the cold email")


class EmailSequence(BaseModel):
    cold: EmailDraft = Field(description="The first cold email; give 3-5 subject options")
    followups: list[FollowupEmail] = Field(min_length=3, max_length=4, description="Last one is a polite breakup email")


class DmScript(BaseModel):
    opener: str = Field(description="First DM, short")
    follow_up: str = Field(description="Bump if no reply after a few days")


class ScriptOut(BaseModel):
    kind: Literal["LOOM", "CALL", "COLD_EMAIL", "FOLLOWUP_EMAIL", "DM_INSTAGRAM", "DM_LINKEDIN", "DM_FACEBOOK"]
    title: str
    subjects: list[str] = Field(default_factory=list)
    body: str
    data: dict = Field(default_factory=dict)
    sequence: int | None = None


class ScriptsResult(BaseModel):
    scripts: list[ScriptOut]


class FollowupDraft(BaseModel):
    action: Literal["email", "call", "loom", "dm", "wait", "stop"] = Field(
        description="Best next action. 'stop' if they asked not to be contacted; 'wait' if a reply is pending"
    )
    reason: str = Field(description="One sentence explaining why")
    subject: str | None = Field(default=None, description="For emails only")
    body: str | None = Field(default=None, description="Message text, or talking points for calls/looms")
    wait_days: int | None = Field(default=None, description="If action is wait, how many days")


class ReplyClassification(BaseModel):
    label: Literal[
        "INTERESTED", "MEETING_REQUEST", "QUESTION", "NOT_NOW", "NOT_INTERESTED", "UNSUBSCRIBE", "OUT_OF_OFFICE"
    ]
    confidence: float = Field(ge=0, le=1)
    summary: str = Field(description="One-line summary of what they said")
    remind_in_days: int | None = Field(
        default=None, description="For NOT_NOW / OUT_OF_OFFICE: suggested days until a gentle check-in"
    )
    suggested_subject: str | None = None
    suggested_response: str | None = Field(
        default=None, description="Short reply the sender could send; empty for UNSUBSCRIBE"
    )


# ───────────── Responses ─────────────


class UsageEntry(BaseModel):
    agent: str
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0
    ok: bool = True
    error: str | None = None


class AgentResponse(BaseModel):
    thread_id: str
    status: Literal["done", "awaiting_review"]
    result: dict
    usage: list[UsageEntry] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


AuditRequest.model_rebuild()
ScriptsRequest.model_rebuild()
FollowupRequest.model_rebuild()
