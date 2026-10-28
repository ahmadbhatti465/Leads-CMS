"""Run with `python -m app`. Uses a selector event loop on Windows (required by async psycopg)."""

import asyncio
import sys

import uvicorn

from .config import get_settings


def main() -> None:
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())  # type: ignore[attr-defined]
    settings = get_settings()
    config = uvicorn.Config("app.main:app", host=settings.host, port=settings.port, loop="none", proxy_headers=False)
    asyncio.run(uvicorn.Server(config).serve())


if __name__ == "__main__":
    main()
