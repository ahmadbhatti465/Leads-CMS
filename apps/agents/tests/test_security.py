"""Security fixes from the Nov 2026 audit: API keys stay out of URLs/logs, Lighthouse host pinning."""

import logging

import httpx

from app import fetch
from app.audit.lighthouse import chrome_flags, host_pin_rule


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
