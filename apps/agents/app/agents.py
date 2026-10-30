"""Agent implementations. Each returns (result, usage, warnings) and never sends anything anywhere."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from typing import Any

from . import embeddings, social
from .audit import run_audit
from .audit.needs import fit, offered, service_needs
from .audit.rules import rule_problems, scores_digest, severity
from .context import build_context, history_block, lead_block, profile_block, research_block, seller
from .llm import AgentError, AgentFailed, LLMRunner
from .prompts import prompt, style
from .research import collect_site_text
from .schemas import (
    AuditDigest,
    AuditInsights,
    AuditRequest,
    CallScript,
    ClassifyRequest,
    DmScript,
    EmailSequence,
    FollowupDraft,
    FollowupRequest,
    LoomScript,
    ProviderConfig,
    ReplyClassification,
    ResearchRequest,
    ResearchResult,
    ScriptOut,
    ScriptsRequest,
    ServiceNeed,
    SocialExtraction,
    SocialMetrics,
    SocialRequest,
    UsageEntry,
)

Emit = Callable[[str], None]
Out = tuple[dict[str, Any], list[UsageEntry], list[str]]


# ───────────── Research ─────────────


async def research_agent(req: ResearchRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    if not req.lead.website:
        raise AgentError("This lead has no website to research.", 400)
    if not providers:
        raise AgentError("No AI provider is set up. Add an API key in Settings → AI providers.", 400)
    emit("Reading their website…")
    final_url, title, text = await collect_site_text(req.lead.website)
    if len(text.strip()) < 80:
        raise AgentError("The website has almost no readable text (it may be built entirely with JavaScript).", 422)
    emit("Summarizing the business…")
    result, usage = await runner.structured(
        agent="research",
        schema=ResearchResult,
        system=prompt("research", seller=seller(req.profile)),
        user=f"{lead_block(req.lead)}\n\nPage title: {title}\nURL: {final_url}\n\nWEBSITE TEXT:\n{text}",
        providers=providers,
        temperature=0.2,
    )
    return {"research": result.model_dump(), "url": final_url}, usage, []


# ───────────── Audit ─────────────


def _findings_for_llm(raw: dict[str, Any], problems: list, needs: list[ServiceNeed]) -> str:
    lh = raw.get("lighthouse") or {}
    page = raw.get("page") or {}
    compact = {
        "url": raw.get("final_url") or raw.get("url"),
        "rule_based_findings": [f"[{p.impact}] {p.title}: {p.detail}" for p in problems],
        "scores": scores_digest(raw),
        "mobile_metrics": {k: v.get("display") for k, v in ((lh.get("mobile") or {}).get("metrics") or {}).items()},
        "top_speed_opportunities": [f"{o['title']} ({o.get('display') or ''})" for o in (lh.get("mobile") or {}).get("opportunities", [])],
        "failed_seo_checks": (lh.get("mobile") or {}).get("failed_seo_audits", []),
        "title": page.get("title"),
        "meta_description": page.get("meta_description"),
        "h1": page.get("h1"),
        "schema_types": page.get("schema_types"),
        "word_count": page.get("word_count"),
        "services_they_need": [f"[{n.level}] {n.service}: {'; '.join(n.reasons)}" for n in needs[:4]],
    }
    return json.dumps(compact, ensure_ascii=False, indent=1)


async def audit_agent(req: AuditRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    url = req.url or req.lead.website
    if not url:
        raise AgentError("This lead has no website to audit.", 400)
    raw, warnings = await run_audit(
        url, run_lighthouse=req.run_lighthouse, max_links=req.max_links, lead_socials=req.lead.socials, emit=emit
    )
    problems = rule_problems(raw)
    sev = severity(problems, raw)
    top = problems[0] if problems else None
    summary = (
        f"Found {len(problems)} issues on the site; the biggest is: {top.title.lower()}." if top else "No major issues found."
    )
    hook = f"I noticed {top.detail[0].lower() + top.detail[1:]}" if top else None
    all_needs = service_needs(raw)
    needs = offered(all_needs, req.profile)
    lead_fit = fit(raw)
    usage: list[UsageEntry] = []

    if providers and not raw.get("error"):
        emit("Writing the plain-English problem list…")
        context = research_block(req.research)
        user = (f"## ABOUT THE BUSINESS\n{context}\n\n" if context else "") + f"## AUDIT FINDINGS\n{_findings_for_llm(raw, problems, needs)}"
        try:
            insights, usage = await runner.structured(
                agent="audit", schema=AuditInsights, system=prompt("audit", seller=seller(req.profile)), user=user, providers=providers, temperature=0.2
            )
            problems, summary, hook = insights.problems or problems, insights.summary, insights.hook
        except AgentFailed as exc:
            usage = exc.usage
            warnings.append(f"AI summary skipped ({exc.message}). Showing the rule-based findings instead.")
    elif not providers:
        warnings.append("No AI key set up — showing rule-based findings (free). Add a key for a plain-English summary.")

    lh = raw.get("lighthouse") or {}
    result = {
        "url": raw.get("final_url") or raw.get("url"),
        "raw": {k: v for k, v in raw.items() if k != "lighthouse"},
        "lighthouse_mobile": lh.get("mobile"),
        "lighthouse_desktop": lh.get("desktop"),
        "problems": [p.model_dump() for p in problems],
        "summary": summary,
        "hook": hook,
        "severity": sev,
        "scores": scores_digest(raw),
        "error": raw.get("error"),
        "needs": [n.model_dump() for n in all_needs],
        "fit": lead_fit.model_dump(),
    }
    return result, usage, warnings


# ───────────── Social media ─────────────


async def social_agent(req: SocialRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    today = social.today_from(req.today)
    name = social.PLATFORM_LABEL.get(req.platform, req.platform)
    assisted = bool((req.text or "").strip() or req.image)
    if not assisted and not req.manual and not (req.platform == "youtube" and req.url):
        raise AgentError("Paste the profile's text, add a screenshot, or fill in the numbers you can see.", 400)
    if assisted and not providers and not req.manual:
        raise AgentError("Reading pasted text or screenshots needs an AI key (Settings → AI providers). Or fill in the numbers by hand — that's free.", 400)

    metrics, warnings, usage = SocialMetrics(), [], []
    source = "manual"
    if req.platform == "youtube" and req.url:
        emit("Reading the YouTube channel…")
        key = req.youtube_api_key.get_secret_value() if req.youtube_api_key else None
        try:
            metrics, warnings = await social.youtube_metrics(req.url, key, today)
        except AgentError:
            raise
        except Exception as exc:  # noqa: BLE001 — never echo URLs (they carry the API key)
            raise AgentError(f"Couldn't reach YouTube ({type(exc).__name__}).", 502) from exc
        source = "youtube_api" if key else "youtube_rss"

    extra, summary, hook = [], None, None
    if assisted and providers:
        emit(f"Reading the {name} profile…")
        user = "\n\n".join(
            x
            for x in [
                f"## BUSINESS\n{lead_block(req.lead)}",
                f"## PROFILE URL\n{req.url}" if req.url else None,
                f"## PASTED PROFILE TEXT\n{req.text.strip()[:12000]}" if (req.text or "").strip() else None,
                "## SCREENSHOT\nAttached." if req.image else None,
            ]
            if x
        )
        try:
            found, usage = await runner.structured(
                agent="social",
                schema=SocialExtraction,
                system=prompt("social", seller=seller(req.profile), platform=name, today=today.isoformat()),
                user=user,
                providers=providers,
                temperature=0.2,
                images=[req.image] if req.image else None,
            )
            metrics = social.merge(metrics, found.metrics)
            extra, summary, hook = found.issues, found.summary, found.hook
            source = "assisted"
        except AgentFailed as exc:
            if not req.manual:
                raise
            usage = exc.usage
            warnings.append(f"AI reading skipped ({exc.message}). Used the numbers you typed.")

    metrics = social.merge(metrics, req.manual)
    issues = social.merge_issues(social.rule_issues(req.platform, metrics, today), extra)
    top = issues[0] if issues else None
    if not summary:
        summary = f"{len(issues)} issue{'s' if len(issues) != 1 else ''} on {name}" + (f"; the biggest: {top.title.lower()}." if top else ". Looks healthy.")
    if not hook and top:
        hook = f"I was looking at your {name} and noticed {top.detail[0].lower() + top.detail[1:]}"
    result = {
        "platform": req.platform,
        "url": req.url,
        "source": source,
        "metrics": metrics.model_dump(),
        "issues": [p.model_dump() for p in issues],
        "score": social.health(issues),
        "summary": summary,
        "hook": hook,
    }
    return result, usage, warnings


# ───────────── Scripts ─────────────


def _render_loom(s: LoomScript) -> str:
    return "\n\n".join(f"[{x.timestamp}] {x.label}\nSay: {x.script}\nShow: {x.on_screen}" for x in s.sections)


def _render_call(s: CallScript) -> str:
    parts = [
        f"OPENER\n{s.opener}",
        f"PERMISSION\n{s.permission}",
        f"PAIN POINT\n{s.pain_point}",
        f"VALUE\n{s.value}",
        "QUESTIONS\n" + "\n".join(f"• {q}" for q in s.questions),
        "OBJECTIONS\n" + "\n\n".join(f"“{o.objection}”\n→ {o.response}" for o in s.objections),
        f"CLOSE\n{s.close}",
        f"VOICEMAIL\n{s.voicemail}",
    ]
    return "\n\n".join(parts)


async def _one_script(kind: str, req: ScriptsRequest, providers: list[ProviderConfig], runner: LLMRunner, context: str):
    rules = style(req.tone, req.language)
    me = seller(req.profile)
    extra = f"\n\nExtra instructions from the sender: {req.instructions}" if req.instructions else ""
    user = f"{context}{extra}"
    if kind == "loom":
        s, u = await runner.structured(agent="script_writer", schema=LoomScript, system=f"{prompt('script_loom', seller=me)}\n\n{rules}", user=user, providers=providers)
        return [ScriptOut(kind="LOOM", title=s.title, body=_render_loom(s), data=s.model_dump())], u
    if kind == "call":
        s, u = await runner.structured(agent="script_writer", schema=CallScript, system=f"{prompt('script_call', seller=me)}\n\n{rules}", user=user, providers=providers)
        return [ScriptOut(kind="CALL", title="Cold call script", body=_render_call(s), data=s.model_dump())], u
    if kind == "email_sequence":
        s, u = await runner.structured(agent="script_writer", schema=EmailSequence, system=f"{prompt('script_email', seller=me)}\n\n{rules}", user=user, providers=providers)
        out = [ScriptOut(kind="COLD_EMAIL", title="Cold email", subjects=s.cold.subjects, body=s.cold.body, sequence=0)]
        out += [
            ScriptOut(
                kind="FOLLOWUP_EMAIL",
                title=f"Follow-up {i} (day {f.day_offset})",
                subjects=f.subjects,
                body=f.body,
                data={"day_offset": f.day_offset},
                sequence=i,
            )
            for i, f in enumerate(s.followups, start=1)
        ]
        return out, u
    platform = kind.removeprefix("dm_")
    s, u = await runner.structured(
        agent="script_writer",
        schema=DmScript,
        system=f"{prompt('script_dm', platform=platform.capitalize(), seller=me)}\n\n{rules}",
        user=user,
        providers=providers,
        temperature=0.6,
    )
    return [
        ScriptOut(kind=f"DM_{platform.upper()}", title=f"{platform.capitalize()} DM", body=s.opener, data=s.model_dump())  # type: ignore[arg-type]
    ], u


async def scripts_agent(req: ScriptsRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    if not providers:
        raise AgentError("No AI provider is set up. Add an API key in Settings → AI providers (or use a template — that's free).", 400)
    context = build_context(req.lead, req.profile, req.research, req.audit, req.social)
    emit(f"Writing {len(req.kinds)} script{'s' if len(req.kinds) > 1 else ''}…")
    results = await asyncio.gather(*(_one_script(k, req, providers, runner, context) for k in req.kinds), return_exceptions=True)

    scripts: list[ScriptOut] = []
    usage: list[UsageEntry] = []
    warnings: list[str] = []
    for kind, res in zip(req.kinds, results, strict=True):
        if isinstance(res, AgentFailed):
            usage += res.usage
            warnings.append(f"{kind.replace('_', ' ')}: {res.message}")
        elif isinstance(res, BaseException):
            raise res
        else:
            scripts += res[0]
            usage += res[1]
    if not scripts:
        raise AgentFailed(" / ".join(warnings) or "Script generation failed.", usage)
    return {"scripts": [s.model_dump() for s in scripts]}, usage, warnings


# ───────────── Follow-up ─────────────


async def followup_agent(req: FollowupRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    if not providers:
        raise AgentError("No AI provider is set up. Add an API key in Settings → AI providers.", 400)
    recent = req.history[-12:]
    last_in = next((h for h in reversed(req.history) if h.direction == "IN" and h.body), None)
    query = (last_in.body if last_in else None) or req.step.instruction or req.lead.problem_found or req.lead.name
    emit("Reading the conversation history…")
    older = await embeddings.relevant_history(req.lead.id, query or "", k=5, exclude_ids={h.id for h in recent if h.id})

    step = req.step
    planned = f"Step {step.step_number} of {step.total_steps}: {step.channel.lower()} (day {step.day_offset})"
    if step.instruction:
        planned += f"\nInstruction: {step.instruction}"
    user = "\n\n".join(
        x
        for x in [
            build_context(req.lead, req.profile, req.research, req.audit, req.social),
            f"## OLDER RELEVANT MESSAGES\n{history_block(older, 2500)}" if older else None,
            f"## RECENT CONVERSATION (oldest first)\n{history_block(recent)}",
            f"## PLANNED NEXT STEP\n{planned}",
        ]
        if x
    )
    emit("Drafting the next message…")
    draft, usage = await runner.structured(
        agent="followup",
        schema=FollowupDraft,
        system=f"{prompt('followup', seller=seller(req.profile))}\n\n{style(req.tone, req.language)}",
        user=user,
        providers=providers,
    )
    return {"draft": draft.model_dump()}, usage, []


# ───────────── Reply classifier ─────────────


async def classify_agent(req: ClassifyRequest, providers: list[ProviderConfig], runner: LLMRunner, emit: Emit) -> Out:
    if not providers:
        raise AgentError("No AI provider is set up. Add an API key in Settings → AI providers.", 400)
    emit("Classifying the reply…")
    user = "\n\n".join(
        [
            f"## LEAD\n{lead_block(req.lead)}",
            f"## ME\n{profile_block(req.profile)}",
            f"## EARLIER CONVERSATION\n{history_block(req.history[-8:], 3000)}",
            f"## THEIR REPLY\n{req.reply[:6000]}",
        ]
    )
    result, usage = await runner.structured(
        agent="reply_classifier",
        schema=ReplyClassification,
        system=f"{prompt('classify', seller=seller(req.profile))}\n\n{style('friendly', req.language)}",
        user=user,
        providers=providers,
        temperature=0.1,
    )
    return {"classification": result.model_dump()}, usage, []


def audit_digest_from(result: dict[str, Any]) -> AuditDigest:
    return AuditDigest.model_validate(
        {k: result.get(k) for k in ("url", "problems", "hook", "summary")} | {"scores": result.get("scores") or {}}
    )
