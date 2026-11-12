"""FastAPI entrypoint. Internal-only: every route requires the shared X-Internal-Secret header."""

from __future__ import annotations

import json
import logging
import secrets
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.responses import JSONResponse
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from pydantic import BaseModel, SecretStr
from sse_starlette.sse import EventSourceResponse

from . import db, embeddings, graph
from .audit.lighthouse import lighthouse_command
from .config import get_settings
from .llm import AgentError, AgentFailed
from .schemas import (
    AgentRequest,
    AgentResponse,
    AuditRequest,
    ClassifyRequest,
    EmbedRequest,
    FollowupRequest,
    ResearchRequest,
    ReviewRequest,
    ScriptsRequest,
    SocialRequest,
    UsageEntry,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
# httpx logs every request URL at INFO. Those URLs can carry query-string secrets of third-party APIs and
# the addresses of every site audited, so only its warnings are kept.
for noisy in ("httpx", "httpcore"):
    logging.getLogger(noisy).setLevel(logging.WARNING)
log = logging.getLogger("leadflow.agents")


@asynccontextmanager
async def lifespan(app: FastAPI):
    checkpointer: Any = InMemorySaver()
    try:
        _, graph_pool = await db.open_pools()
        if graph_pool:
            from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

            checkpointer = AsyncPostgresSaver(graph_pool)  # type: ignore[arg-type]
            await checkpointer.setup()
            log.info("Using Postgres checkpointer (schema %s)", db.CHECKPOINT_SCHEMA)
    except Exception:  # noqa: BLE001 — the service still works without persistence
        log.exception("Postgres unavailable; falling back to in-memory checkpoints")
    app.state.graph = graph.build_graph(checkpointer)
    app.state.db_ok = db.app_pool() is not None
    yield
    await db.close_pools()


app = FastAPI(title="LeadFlow agents", version="0.1.0", lifespan=lifespan)


def require_secret(x_internal_secret: str = Header(default="")) -> None:
    expected = get_settings().agents_internal_secret
    if not expected:
        raise HTTPException(503, "AGENTS_INTERNAL_SECRET is not configured")
    if not secrets.compare_digest(x_internal_secret.encode(), expected.encode()):
        raise HTTPException(401, "Invalid internal secret")


@app.exception_handler(AgentError)
async def agent_error_handler(_request, exc: AgentError):
    usage = [u.model_dump() for u in exc.usage] if isinstance(exc, AgentFailed) else []
    return JSONResponse({"error": exc.message, "usage": usage}, status_code=exc.status)


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "db": bool(getattr(app.state, "db_ok", False)),
        "lighthouse": lighthouse_command() is not None,
        "embedding_model": get_settings().embedding_model,
    }


# ───────────── Running the graph ─────────────


UNCHECKPOINTED = ("youtube_api_key", "image")


def _extras(req: AgentRequest) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name in UNCHECKPOINTED:
        value = getattr(req, name, None)
        if value is not None:
            out[name] = value.get_secret_value() if isinstance(value, SecretStr) else value
    return out


def _initial_state(task: str, req: AgentRequest) -> dict[str, Any]:
    request = req.model_dump(mode="json", exclude={"providers", *UNCHECKPOINTED})
    return {"task": task, "request": request, "lead": request["lead"], "usage": [], "warnings": []}


async def _finish(thread_id: str) -> AgentResponse:
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = await app.state.graph.aget_state(config)
    values = snapshot.values
    return AgentResponse(
        thread_id=thread_id,
        status="awaiting_review" if snapshot.next else "done",
        result=values.get("result") or {},
        usage=[UsageEntry.model_validate(u) for u in values.get("usage", [])],
        warnings=values.get("warnings", []),
    )


async def _run(task: str, req: AgentRequest, stream: bool):
    thread_id = str(uuid.uuid4())
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": 20}
    state = _initial_state(task, req)

    if not stream:
        graph.register_providers(thread_id, req.providers, _extras(req))
        try:
            await app.state.graph.ainvoke(state, config)
            return await _finish(thread_id)
        finally:
            graph.release_providers(thread_id)

    async def events() -> AsyncIterator[dict[str, str]]:
        # Keys are registered only once the stream actually starts: if the client went away before that,
        # the generator never runs (nor its finally) and the decrypted keys would stay in memory.
        graph.register_providers(thread_id, req.providers, _extras(req))
        try:
            async for mode, chunk in app.state.graph.astream(state, config, stream_mode=["custom", "updates"]):
                if mode == "custom":
                    yield {"event": "progress", "data": json.dumps(chunk)}
            yield {"event": "result", "data": (await _finish(thread_id)).model_dump_json()}
        except AgentError as exc:
            usage = [u.model_dump() for u in exc.usage] if isinstance(exc, AgentFailed) else []
            yield {"event": "error", "data": json.dumps({"error": exc.message, "usage": usage})}
        except Exception:  # noqa: BLE001
            log.exception("Agent run %s failed", thread_id)
            yield {"event": "error", "data": json.dumps({"error": "Something went wrong in the AI service. Check its logs.", "usage": []})}
        finally:
            graph.release_providers(thread_id)

    return EventSourceResponse(events(), ping=15)


@app.post("/research", dependencies=[Depends(require_secret)])
async def research(req: ResearchRequest, stream: bool = Query(False)):
    return await _run("research", req, stream)


@app.post("/audit", dependencies=[Depends(require_secret)])
async def audit(req: AuditRequest, stream: bool = Query(False)):
    return await _run("audit", req, stream)


@app.post("/social", dependencies=[Depends(require_secret)])
async def social(req: SocialRequest, stream: bool = Query(False)):
    return await _run("social", req, stream)


@app.post("/scripts", dependencies=[Depends(require_secret)])
async def scripts(req: ScriptsRequest, stream: bool = Query(False)):
    return await _run("scripts", req, stream)


@app.post("/followup", dependencies=[Depends(require_secret)])
async def followup(req: FollowupRequest, stream: bool = Query(False)):
    return await _run("followup", req, stream)


@app.post("/classify", dependencies=[Depends(require_secret)])
async def classify(req: ClassifyRequest, stream: bool = Query(False)):
    return await _run("classify", req, stream)


@app.post("/review/{thread_id}", dependencies=[Depends(require_secret)])
async def review(thread_id: str, body: ReviewRequest) -> AgentResponse:
    """Resumes a run paused at human_review (records the user's decision; still sends nothing)."""
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = await app.state.graph.aget_state(config)
    if not snapshot.next:
        raise HTTPException(404, "No draft is waiting for review on this thread")
    await app.state.graph.ainvoke(Command(resume=body.model_dump()), config)
    return await _finish(thread_id)


class EmbedResponse(BaseModel):
    embedded: int


@app.post("/embed", dependencies=[Depends(require_secret)])
async def embed(req: EmbedRequest) -> EmbedResponse:
    return EmbedResponse(embedded=await embeddings.embed_lead_interactions(req.lead_id, req.limit))
