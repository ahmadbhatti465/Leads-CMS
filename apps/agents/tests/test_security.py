"""Security fixes from the Nov 2026 audit: API keys stay out of URLs/logs, Lighthouse host pinning."""

import logging

import httpx

from app import fetch
from app.audit.lighthouse import chrome_flags, host_pin_rule, resolver_rules


async def _no_check(_url: str) -> None:
    return None


async def test_fetch_headers_go_only_to_the_original_host(monkeypatch):
    monkeypatch.setattr(fetch, "assert_public_url", _no_check)
    seen: list[tuple[str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.host, request.headers.get("x-goog-api-key")))
        if request.url.host == "api.example" and request.url.path == "/a":
            return httpx.Response(302, headers={"location": "https://api.example/b"})
        if request.url.path == "/b":
            return httpx.Response(302, headers={"location": "https://evil.example/c"})
        return httpx.Response(200, text="ok")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        page = await fetch.fetch_page(http, "https://api.example/a", headers={"X-Goog-Api-Key": "secret"})

    assert page.text == "ok"
    # Same-host redirect keeps the key; the hop to another host doesn't get it.
    assert seen == [("api.example", "secret"), ("api.example", "secret"), ("evil.example", None)]


def test_httpx_request_logging_is_silenced():
    import app.main  # noqa: F401 — importing configures logging

    assert logging.getLogger("httpx").getEffectiveLevel() >= logging.WARNING


def test_youtube_key_never_in_url():
    import inspect

    from app import social

    src = inspect.getsource(social.youtube_metrics)
    assert "key=" not in src
    assert "X-Goog-Api-Key" in src


def test_lighthouse_host_pin_rule():
    assert host_pin_rule("shop.example", ["2606:4700::1", "93.184.216.34"]) == "MAP shop.example 93.184.216.34"
    assert host_pin_rule("v6.example", ["2606:4700::1"]) == "MAP v6.example [2606:4700::1]"
    flags = chrome_flags("MAP shop.example 93.184.216.34")
    assert flags.startswith("--headless=new --no-sandbox")
    assert flags.endswith('--host-resolver-rules="MAP shop.example 93.184.216.34"')
    assert "host-resolver-rules" not in chrome_flags(None)
    rules = resolver_rules("MAP shop.example 93.184.216.34")
    assert rules.startswith("MAP shop.example 93.184.216.34, ")
    for name in ("postgres", "web", "localhost", "host.docker.internal"):
        assert f"MAP {name} ~NOTFOUND" in rules


def test_ipv4_embedding_ipv6_ranges_are_blocked():
    for addr in ("64:ff9b::a00:1", "2002:a00:1::1", "fec0::1", "::ffff:10.0.0.1", "::1"):
        assert fetch._is_blocked(addr), addr  # noqa: SLF001
    assert not fetch._is_blocked("2606:4700::1")  # noqa: SLF001


async def test_gzip_bomb_is_capped_while_decompressing(monkeypatch):
    import gzip

    monkeypatch.setattr(fetch, "assert_public_url", _no_check)
    bomb = gzip.compress(b"\0" * (fetch.MAX_BYTES * 4))

    def handler(_request: httpx.Request) -> httpx.Response:
        # A real stream, as from the network (content= would be decoded in memory up front).
        return httpx.Response(200, stream=httpx.ByteStream(bomb), headers={"content-encoding": "gzip"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        page = await fetch.fetch_page(http, "https://bomb.example/")
    assert len(page.text) == fetch.MAX_BYTES


async def test_fetch_has_an_overall_deadline(monkeypatch):
    import asyncio

    import pytest

    monkeypatch.setattr(fetch, "assert_public_url", _no_check)
    monkeypatch.setattr(fetch, "TOTAL_TIMEOUT_S", 0.2)

    class Drip(httpx.AsyncByteStream):
        async def __aiter__(self):
            while True:
                await asyncio.sleep(0.05)
                yield b"x"

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, stream=Drip())

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        with pytest.raises(httpx.TimeoutException):
            await fetch.fetch_page(http, "https://slow.example/")
