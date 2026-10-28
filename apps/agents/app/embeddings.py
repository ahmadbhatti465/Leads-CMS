"""Free local embeddings (fastembed, CPU) stored in pgvector on Interaction.embedding."""

from __future__ import annotations

import asyncio
import logging
from functools import lru_cache

from .config import get_settings
from .db import app_pool
from .schemas import HistoryItem

log = logging.getLogger(__name__)
DIM = 384


@lru_cache(maxsize=1)
def _model():
    from fastembed import TextEmbedding

    log.info("Loading embedding model %s (first run downloads ~130 MB)…", get_settings().embedding_model)
    return TextEmbedding(model_name=get_settings().embedding_model)


def _embed_sync(texts: list[str]) -> list[list[float]]:
    return [vec.tolist() for vec in _model().embed(texts, batch_size=32)]


async def embed(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    return await asyncio.to_thread(_embed_sync, texts)


def to_pgvector(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in vec) + "]"


def interaction_text(row: dict) -> str:
    who = {"IN": "Lead wrote", "OUT": "I sent", "NONE": "Note"}.get(row.get("direction") or "NONE", "")
    parts = [f"{who} ({row.get('type', '').lower()}, {str(row.get('occurredAt', ''))[:10]})"]
    for key in ("subject", "outcome", "body"):
        if row.get(key):
            parts.append(str(row[key])[:2000])
    return "\n".join(parts)


async def embed_lead_interactions(lead_id: str, limit: int = 200) -> int:
    """Embeds this lead's interactions that don't have an embedding yet. Returns how many were embedded."""
    pool = app_pool()
    if not pool:
        return 0
    async with pool.connection() as conn:
        rows = await (
            await conn.execute(
                'SELECT id, type, direction, subject, body, outcome, "occurredAt" FROM "Interaction" '
                'WHERE "leadId" = %s AND embedding IS NULL AND type <> %s ORDER BY "occurredAt" DESC LIMIT %s',
                (lead_id, "STAGE_CHANGE", limit),
            )
        ).fetchall()
        if not rows:
            return 0
        vectors = await embed([interaction_text(r) for r in rows])
        async with conn.cursor() as cur:
            await cur.executemany(
                'UPDATE "Interaction" SET embedding = %s::vector WHERE id = %s',
                [(to_pgvector(v), r["id"]) for r, v in zip(rows, vectors, strict=True)],
            )
    return len(rows)


async def relevant_history(lead_id: str, query: str, k: int = 6, exclude_ids: set[str] | None = None) -> list[HistoryItem]:
    """Retrieves the k most relevant past interactions for a lead (semantic search)."""
    pool = app_pool()
    if not pool or not query.strip():
        return []
    try:
        await embed_lead_interactions(lead_id)
        [vec] = await embed([query])
        async with pool.connection() as conn:
            rows = await (
                await conn.execute(
                    'SELECT id, type, direction, platform, subject, body, outcome, "occurredAt" FROM "Interaction" '
                    'WHERE "leadId" = %s AND embedding IS NOT NULL ORDER BY embedding <=> %s::vector LIMIT %s',
                    (lead_id, to_pgvector(vec), k + len(exclude_ids or ())),
                )
            ).fetchall()
    except Exception:  # noqa: BLE001 — retrieval is an optimization, never a hard failure
        log.exception("Semantic history retrieval failed for lead %s", lead_id)
        return []
    items = [
        HistoryItem(
            id=r["id"],
            type=r["type"],
            direction=r["direction"],
            platform=r["platform"],
            subject=r["subject"],
            body=r["body"],
            outcome=r["outcome"],
            occurred_at=r["occurredAt"].isoformat(),
        )
        for r in rows
        if r["id"] not in (exclude_ids or set())
    ]
    return sorted(items[:k], key=lambda h: h.occurred_at)
