"""Safe HTTP fetching for user-supplied websites (SSRF-guarded on every redirect hop)."""

from __future__ import annotations

import asyncio
import ipaddress
import socket
import time
import zlib
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlparse

import httpcore
import httpx

from .config import get_settings
from .llm import AgentError

USER_AGENT = "Mozilla/5.0 (compatible; LeadFlowAudit/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"
MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 8
# Whole-request deadline: the client timeout is per read, so a site sending one byte every few
# seconds could otherwise hold an audit open indefinitely.
TOTAL_TIMEOUT_S = 45
# Ranges that embed an IPv4 address (NAT64, 6to4) or are deprecated site-local: an attacker can use
# them to reach an internal IPv4 host where the network translates them.
_BLOCKED_V6 = [ipaddress.ip_network(n) for n in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "fec0::/10")]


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
        or (ip.version == 6 and any(ip in n for n in _BLOCKED_V6))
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
        # Every address passed the check; try them in turn (an unreachable IPv6 one mustn't make the
        # site look down).
        last: Exception | None = None
        for address in addresses:
            try:
                return await self._inner.connect_tcp(
                    address, port, timeout=timeout, local_address=local_address, socket_options=socket_options
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                last = exc
        assert last is not None
        raise last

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
        # Only encodings _read_capped can decompress with a size limit.
        headers={"User-Agent": USER_AGENT, "Accept-Language": "en;q=0.9,*;q=0.5", "Accept-Encoding": "gzip, deflate"},
        timeout=httpx.Timeout(timeout, connect=10),
        follow_redirects=False,
        transport=_transport(),
    )


async def _read_capped(resp: httpx.Response) -> bytes:
    """Reads at most MAX_BYTES of *decoded* body. Decompression is bounded per chunk, so a small
    compressed response can't expand to gigabytes in memory (gzip bomb)."""
    if resp.is_stream_consumed:  # an in-memory response (tests, mock transports): already decoded
        return resp.content[:MAX_BYTES]
    encoding = resp.headers.get("content-encoding", "").lower().strip()
    if encoding not in ("", "identity", "gzip", "x-gzip", "deflate"):
        # Not one we asked for; let httpx decode it, still capped per chunk.
        chunks, size = [], 0
        async for chunk in resp.aiter_bytes():
            chunks.append(chunk)
            size += len(chunk)
            if size > MAX_BYTES:
                break
        return b"".join(chunks)[:MAX_BYTES]

    decoder = None
    if encoding in ("gzip", "x-gzip"):
        decoder = zlib.decompressobj(31)
    elif encoding == "deflate":
        decoder = zlib.decompressobj(15)
    out, size = [], 0
    async for raw in resp.aiter_raw():
        if decoder is None:
            data = raw[: MAX_BYTES - size]
        else:
            try:
                data = decoder.decompress(raw, MAX_BYTES - size)
            except zlib.error:
                if encoding == "deflate" and size == 0 and not out:
                    decoder = zlib.decompressobj(-15)  # raw deflate, as some servers send it
                    data = decoder.decompress(raw, MAX_BYTES - size)
                else:
                    break
        out.append(data)
        size += len(data)
        if size >= MAX_BYTES:
            break
    return b"".join(out)


async def fetch_page(
    http: httpx.AsyncClient,
    url: str,
    method: str = "GET",
    read_body: bool = True,
    headers: dict[str, str] | None = None,
) -> Page:
    """Fetches a URL, following redirects safely and capping the body at 5 MB, within TOTAL_TIMEOUT_S.

    `headers` (e.g. an API key) are sent only to the original host: a redirect elsewhere drops them.
    """
    try:
        async with asyncio.timeout(TOTAL_TIMEOUT_S):
            return await _fetch_page(http, url, method, read_body, headers)
    except TimeoutError as exc:
        raise httpx.ReadTimeout(f"{url} took longer than {TOTAL_TIMEOUT_S}s") from exc


async def _fetch_page(
    http: httpx.AsyncClient,
    url: str,
    method: str,
    read_body: bool,
    headers: dict[str, str] | None,
) -> Page:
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
            body = await _read_capped(resp) if read_body else b""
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
