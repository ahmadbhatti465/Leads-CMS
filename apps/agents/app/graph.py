"""One LangGraph graph for all agent tasks.

    START ─┬─ research ─────────────────────────────▶ research_node ─▶ END
           ├─ audit ────────────────────────────────▶ audit_node ────▶ END
           ├─ scripts ─▶ (research_node if needed) ─▶ script_writer_node ─▶ human_review ─▶ END
           ├─ followup ─────────────────────────────▶ followup_node ─────▶ human_review ─▶ END
           └─ classify ─────────────────────────────▶ reply_classifier_node ─▶ human_review ─▶ END

human_review is a LangGraph interrupt: every draft stops there and waits for the user.
Nothing is ever sent by the system.

API keys are deliberately NOT part of the graph state (state is checkpointed to Postgres);
they live in an in-memory registry for the duration of a run.
"""

from __future__ import annotations

import operator
from typing import Annotated, Any, TypedDict

from langchain_core.runnables import RunnableConfig
from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from . import agents
from .llm import LangChainRunner, LLMRunner
from .schemas import (
    AuditRequest,
    ClassifyRequest,
    FollowupRequest,
    ProviderConfig,
    ResearchRequest,
    ResearchResult,
    ScriptsRequest,
    SocialRequest,
)


class State(TypedDict, total=False):
    task: str
    request: dict[str, Any]
    lead: dict[str, Any]
    research: dict[str, Any] | None
    audit: dict[str, Any] | None
    scripts: list[dict[str, Any]] | None
    next_action: dict[str, Any] | None
    classification: dict[str, Any] | None
    result: dict[str, Any]
    usage: Annotated[list[dict[str, Any]], operator.add]
    warnings: Annotated[list[str], operator.add]
    review: dict[str, Any] | None


# ───────────── Run-scoped dependencies (kept out of checkpointed state) ─────────────

_providers: dict[str, list[ProviderConfig]] = {}
# Request fields too secret (API keys) or too big (screenshots) to checkpoint in Postgres.
_extras: dict[str, dict[str, Any]] = {}
_runner: LLMRunner = LangChainRunner()


def set_runner(runner: LLMRunner) -> None:
    """Swap the LLM runner (tests use a fake that costs nothing)."""
    global _runner
    _runner = runner


def register_providers(thread_id: str, providers: list[ProviderConfig], extras: dict[str, Any] | None = None) -> None:
    _providers[thread_id] = providers
    if extras:
        _extras[thread_id] = extras


def release_providers(thread_id: str) -> None:
    _providers.pop(thread_id, None)
    _extras.pop(thread_id, None)


def _deps(config: RunnableConfig) -> tuple[list[ProviderConfig], LLMRunner]:
    thread_id = config["configurable"]["thread_id"]
    return _providers.get(thread_id, []), _runner


def _emit():
    writer = get_stream_writer()
    return lambda message: writer({"message": message})


def _usage(entries) -> list[dict[str, Any]]:
    return [u.model_dump() for u in entries]


# ───────────── Nodes ─────────────


async def research_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    req = ResearchRequest.model_validate({**state["request"], "providers": []})
    result, usage, warnings = await agents.research_agent(req, providers, runner, _emit())
    update: dict[str, Any] = {"research": result["research"], "usage": _usage(usage), "warnings": warnings}
    if state["task"] == "research":
        update["result"] = result
    return update


async def audit_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    req = AuditRequest.model_validate({**state["request"], "providers": []})
    result, usage, warnings = await agents.audit_agent(req, providers, runner, _emit())
    return {"audit": result, "result": result, "usage": _usage(usage), "warnings": warnings}


async def social_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    extras = _extras.get(config["configurable"]["thread_id"], {})
    req = SocialRequest.model_validate({**state["request"], "providers": [], **extras})
    result, usage, warnings = await agents.social_agent(req, providers, runner, _emit())
    return {"result": result, "usage": _usage(usage), "warnings": warnings}


async def script_writer_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    payload = {**state["request"], "providers": []}
    if state.get("research") and not payload.get("research"):
        payload["research"] = state["research"]
    req = ScriptsRequest.model_validate(payload)
    result, usage, warnings = await agents.scripts_agent(req, providers, runner, _emit())
    if state.get("research"):
        result["research"] = state["research"]
    return {"scripts": result["scripts"], "result": result, "usage": _usage(usage), "warnings": warnings}


async def followup_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    req = FollowupRequest.model_validate({**state["request"], "providers": []})
    result, usage, warnings = await agents.followup_agent(req, providers, runner, _emit())
    return {"next_action": result["draft"], "result": result, "usage": _usage(usage), "warnings": warnings}


async def reply_classifier_node(state: State, config: RunnableConfig) -> dict[str, Any]:
    providers, runner = _deps(config)
    req = ClassifyRequest.model_validate({**state["request"], "providers": []})
    result, usage, warnings = await agents.classify_agent(req, providers, runner, _emit())
    return {"classification": result["classification"], "result": result, "usage": _usage(usage), "warnings": warnings}


def human_review(state: State) -> dict[str, Any]:
    """Pauses the run. The draft is shown to the user, who sends it themselves."""
    decision = interrupt({"task": state["task"], "draft": state.get("result")})
    return {"review": decision if isinstance(decision, dict) else {"approved": bool(decision)}}


# ───────────── Routing ─────────────


def route_start(state: State) -> str:
    task = state["task"]
    if task == "scripts":
        req = state["request"]
        needs_research = not req.get("research") and req.get("lead", {}).get("website") and req.get("auto_research", True)
        return "research_node" if needs_research else "script_writer_node"
    return {
        "research": "research_node",
        "audit": "audit_node",
        "social": "social_node",
        "followup": "followup_node",
        "classify": "reply_classifier_node",
    }[task]


def route_after_research(state: State) -> str:
    return "script_writer_node" if state["task"] == "scripts" else END


def build_graph(checkpointer=None):
    g = StateGraph(State)
    g.add_node("research_node", research_node)
    g.add_node("audit_node", audit_node)
    g.add_node("social_node", social_node)
    g.add_node("script_writer_node", script_writer_node)
    g.add_node("followup_node", followup_node)
    g.add_node("reply_classifier_node", reply_classifier_node)
    g.add_node("human_review", human_review)

    g.add_conditional_edges(
        START,
        route_start,
        ["research_node", "audit_node", "social_node", "script_writer_node", "followup_node", "reply_classifier_node"],
    )
    g.add_conditional_edges("research_node", route_after_research, ["script_writer_node", END])
    g.add_edge("audit_node", END)
    g.add_edge("social_node", END)
    for drafting in ("script_writer_node", "followup_node", "reply_classifier_node"):
        g.add_edge(drafting, "human_review")
    g.add_edge("human_review", END)
    return g.compile(checkpointer=checkpointer)


__all__ = ["build_graph", "register_providers", "release_providers", "set_runner", "State", "ResearchResult"]
