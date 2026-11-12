"""Safe HTTP fetching for user-supplied websites (SSRF-guarded on every redirect hop)."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
import time
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlparse

import httpcore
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


def _is_blocked(addr: str) -> bool:
    ip = ipaddress.ip_address(addr.split("%")[0])
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
        or (ip.version == 4 and ip in ipaddress.ip_network("100.64.0.0/10"))  # carrier-grade NAT
    )


async def public_addresses(host: str) -> list[str]:
    """Resolves a host and returns its addresses, or raises if any of them is private."""
    try:
        addresses = await _resolve(host)
    except OSError as exc:
        raise AgentError(f"Couldn't find the website {host} (DNS lookup failed).", 422) from exc
    if not addresses or any(_is_blocked(a) for a in addresses):
        raise AgentError("That address points to a private network, which LeadFlow won't fetch.", 400)
    return addresses


async def assert_public_url(url: str) -> None:
    """Rejects URLs that point at localhost or private networks, unless explicitly allowed."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise AgentError(f"Not a valid web address: {url}", 400)
    if get_settings().allow_private_urls:
        return
    await public_addresses(parsed.hostname)


class _PinnedBackend(httpcore.AsyncNetworkBackend):
    """Connects to the address that passed the private-network check, so a DNS answer that changes
    between the check and the connection (DNS rebinding) can't redirect us to an internal host.
    TLS still verifies the certificate against the original hostname."""

    def __init__(self) -> None:
        self._inner = httpcore.AnyIOBackend()

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):  # noqa: ANN001
        addresses = await public_addresses(host)
        return await self._inner.connect_tcp(
            addresses[0], port, timeout=timeout, local_address=local_address, socket_options=socket_options
        )

    async def connect_unix_socket(self, path, timeout=None, socket_options=None):  # noqa: ANN001
        raise AgentError("Unix sockets are not allowed.", 400)

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


def _transport() -> httpx.AsyncHTTPTransport:
    transport = httpx.AsyncHTTPTransport()
    if not get_settings().allow_private_urls:
        # httpx doesn't take a network backend directly; its connection pool does.
        transport._pool._network_backend = _PinnedBackend()  # noqa: SLF001
    return transport


def client(timeout: float = 20) -> httpx.AsyncClient:
    # Redirects are followed manually in fetch_page so every hop passes the SSRF check.
    return httpx.AsyncClient(
        headers={"User-Agent": USER_AGENT, "Accept-Language": "en;q=0.9,*;q=0.5"},
        timeout=httpx.Timeout(timeout, connect=10),
        follow_redirects=False,
        transport=_transport(),
    )


async def fetch_page(
    http: httpx.AsyncClient,
    url: str,
    method: str = "GET",
    read_body: bool = True,
    headers: dict[str, str] | None = None,
) -> Page:
    """Fetches a URL, following redirects safely and capping the body at 5 MB.

    `headers` (e.g. an API key) are sent only to the original host: a redirect elsewhere drops them.
    """
    started = time.perf_counter()
    redirects: list[str] = []
    current = url
    origin = urlparse(url).hostname
    for _ in range(MAX_REDIRECTS + 1):
        await assert_public_url(current)
        extra = headers if headers and urlparse(current).hostname == origin else None
        async with http.stream(method, current, headers=extra) as resp:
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
