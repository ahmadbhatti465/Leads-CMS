"""Safe HTTP fetching for user-supplied websites (SSRF-guarded on every redirect hop)."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
import time
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlparse

import httpx

from .config import get_settings
from .llm import AgentError

USER_AGENT = "Mozilla/5.0 (compatible; LeadFlowAudit/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"
MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 8


@dataclass
class Page:
    url: str  # final URL after redirects
    status: int
    headers: dict[str, str]
    text: str
    elapsed_ms: int
    redirects: list[str] = field(default_factory=list)


def normalize_url(url: str) -> str:
    url = url.strip()
    if not url.lower().startswith(("http://", "https://")):
        url = "https://" + url
    return url


async def _resolve(host: str) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return [info[4][0] for info in infos]


async def assert_public_url(url: str) -> None:
    """Rejects URLs that point at localhost or private networks, unless explicitly allowed."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise AgentError(f"Not a valid web address: {url}", 400)
    if get_settings().allow_private_urls:
        return
    try:
        addresses = await _resolve(parsed.hostname)
    except OSError as exc:
        raise AgentError(f"Couldn't find the website {parsed.hostname} (DNS lookup failed).", 422) from exc
    for addr in addresses:
        ip = ipaddress.ip_address(addr.split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise AgentError("That address points to a private network, which LeadFlow won't fetch.", 400)


def client(timeout: float = 20) -> httpx.AsyncClient:
    # Redirects are followed manually in fetch_page so every hop passes the SSRF check.
    return httpx.AsyncClient(
        headers={"User-Agent": USER_AGENT, "Accept-Language": "en;q=0.9,*;q=0.5"},
        timeout=httpx.Timeout(timeout, connect=10),
        follow_redirects=False,
    )


async def fetch_page(http: httpx.AsyncClient, url: str, method: str = "GET", read_body: bool = True) -> Page:
    """Fetches a URL, following redirects safely and capping the body at 5 MB."""
    started = time.perf_counter()
    redirects: list[str] = []
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        await assert_public_url(current)
        async with http.stream(method, current) as resp:
            if resp.is_redirect and "location" in resp.headers:
                redirects.append(current)
                current = urljoin(current, resp.headers["location"])
                continue
            body = b""
            if read_body:
                chunks, size = [], 0
                async for chunk in resp.aiter_bytes():
                    size += len(chunk)
                    chunks.append(chunk)
                    if size > MAX_BYTES:
                        break
                body = b"".join(chunks)
            encoding = resp.encoding or "utf-8"
            return Page(
                url=current,
                status=resp.status_code,
                headers={k.lower(): v for k, v in resp.headers.items()},
                text=body.decode(encoding, errors="replace"),
                elapsed_ms=int((time.perf_counter() - started) * 1000),
                redirects=redirects,
            )
    raise AgentError(f"Too many redirects for {url}", 422)
