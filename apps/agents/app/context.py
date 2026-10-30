"""Builds the compact context block shared by the writing agents (keeps prompts tight = cheaper)."""

from __future__ import annotations

from .schemas import AuditDigest, HistoryItem, LeadInput, Profile, ResearchResult


def _line(label: str, value: object) -> str | None:
    if value in (None, "", [], {}):
        return None
    if isinstance(value, list):
        value = "; ".join(str(v) for v in value)
    return f"{label}: {value}"


def lead_block(lead: LeadInput) -> str:
    lines = [
        _line("Business", lead.company or lead.name),
        _line("Contact person", lead.name if lead.company and lead.name != lead.company else None),
        _line("First name", lead.first_name),
        _line("Website", lead.website),
        _line("Niche", lead.niche),
        _line("Location", ", ".join(x for x in [lead.city, lead.country] if x)),
        _line("Problem I noted", lead.problem_found),
        _line("Notes", (lead.notes or "")[:600]),
        _line("Social profiles", ", ".join(lead.socials.keys())),
    ]
    return "\n".join(x for x in lines if x)


def profile_block(p: Profile) -> str:
    lines = [
        _line("My name", p.my_name),
        _line("Business", p.business_name),
        _line("Services", p.services),
        _line("Past results (only use these, never invent)", p.past_results),
        _line("Portfolio", p.portfolio_links[:3]),
        _line("Booking link", p.booking_link),
    ]
    return "\n".join(x for x in lines if x) or "(no profile details provided)"


def seller(p: Profile) -> str:
    """Who the prompts write for, built from the user's profile so the AI pitches *their* services."""
    who = f"{p.business_name}, a digital services company" if p.business_name else "an independent digital services provider"
    services = " ".join((p.services or "").split())
    if len(services) > 600:
        services = services[:600].rsplit(" ", 1)[0] + "…"
    return f"{who} (services offered: {services})" if services else f"{who} (web development and SEO)"


def research_block(r: ResearchResult | None) -> str | None:
    if not r:
        return None
    lines = [
        _line("Summary", r.summary),
        _line("Services", r.services[:6]),
        _line("Audience", r.audience),
        _line("Brand tone", r.brand_tone),
        _line("Personal details", r.personalization_hooks[:4]),
    ]
    return "\n".join(x for x in lines if x)


def audit_block(a: AuditDigest | None, allowed: list[str] | None = None) -> str | None:
    if not a or not (a.problems or a.hook or a.needs):
        return None
    lines = [f"- [{p.impact}] {p.title}: {p.detail}" for p in a.problems[:6]]
    needs = [n for n in a.needs if n.level != "low" and (not allowed or n.service in allowed)][:3]
    if needs:
        lines.append("Best-fit services to pitch (strongest first): " + " | ".join(f"{n.service} — {'; '.join(n.reasons[:2])}" for n in needs))
    if a.hook:
        lines.append(f"Suggested hook: {a.hook}")
    scores = {k: v for k, v in a.scores.items() if v is not None}
    if scores:
        lines.append("Lighthouse scores: " + ", ".join(f"{k} {v}" for k, v in scores.items()))
    return "\n".join(lines)


def history_block(items: list[HistoryItem], limit_chars: int = 6000) -> str:
    """Oldest → newest, trimmed from the oldest side to stay within budget."""
    out: list[str] = []
    total = 0
    for h in reversed(items):  # newest first while budgeting
        who = {"IN": "THEM", "OUT": "ME"}.get(h.direction, "NOTE")
        head = f"[{h.occurred_at[:10]}] {who} · {h.type.lower()}" + (f" via {h.platform}" if h.platform else "")
        if h.outcome:
            head += f" · {h.outcome}"
        text = "\n".join(x for x in [head, f"Subject: {h.subject}" if h.subject else None, (h.body or "")[:1500]] if x)
        if total + len(text) > limit_chars:
            break
        out.append(text)
        total += len(text)
    return "\n\n".join(reversed(out)) or "(no previous contact)"


def build_context(
    lead: LeadInput,
    profile: Profile,
    research: ResearchResult | None = None,
    audit: AuditDigest | None = None,
    social: list[str] | None = None,
) -> str:
    sections = [
        ("LEAD", lead_block(lead)),
        ("ABOUT THEIR BUSINESS", research_block(research)),
        ("PROBLEMS FOUND ON THEIR WEBSITE", audit_block(audit, list(profile.offered_services))),
        ("THEIR SOCIAL MEDIA", "\n".join(f"- {x}" for x in social[:6]) if social else None),
        ("ME (THE SENDER)", profile_block(profile)),
    ]
    return "\n\n".join(f"## {title}\n{body}" for title, body in sections if body)
