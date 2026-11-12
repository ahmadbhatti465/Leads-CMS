"""Postgres connection pools: one for app data (public schema), one for LangGraph checkpoints."""

from __future__ import annotations

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import get_settings

CHECKPOINT_SCHEMA = "langgraph"

_app_pool: AsyncConnectionPool | None = None
_graph_pool: AsyncConnectionPool | None = None


def _conninfo() -> str:
    url = get_settings().database_url
    # Prisma-style URLs may carry ?schema=public, which libpq doesn't understand.
    return url.split("?")[0] if "schema=" in url else url


async def open_pools() -> tuple[AsyncConnectionPool | None, AsyncConnectionPool | None]:
    global _app_pool, _graph_pool
    if not get_settings().database_url:
        return None, None
    # Keep LangGraph's tables in their own schema so they never clash with Prisma migrations.
    # In Docker the restricted agents role can't create schemas; the web container creates it for us
    # (packages/db/prisma/agents-role.ts), so only create it when it's missing.
    async with await psycopg.AsyncConnection.connect(_conninfo(), autocommit=True) as conn:
        found = await (await conn.execute("SELECT 1 FROM pg_namespace WHERE nspname = %s", (CHECKPOINT_SCHEMA,))).fetchone()
        if not found:
            await conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{CHECKPOINT_SCHEMA}"')
    _app_pool = AsyncConnectionPool(
        _conninfo(), min_size=1, max_size=5, open=False, kwargs={"autocommit": True, "row_factory": dict_row}
    )
    _graph_pool = AsyncConnectionPool(
        _conninfo(),
        min_size=1,
        max_size=5,
        open=False,
        kwargs={
            "autocommit": True,
            "prepare_threshold": 0,
            "row_factory": dict_row,
            "options": f"-c search_path={CHECKPOINT_SCHEMA}",
        },
    )
    await _app_pool.open()
    await _graph_pool.open()
    return _app_pool, _graph_pool


async def close_pools() -> None:
    for pool in (_app_pool, _graph_pool):
        if pool:
            await pool.close()


def app_pool() -> AsyncConnectionPool | None:
    return _app_pool
